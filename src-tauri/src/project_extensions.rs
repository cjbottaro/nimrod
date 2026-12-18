use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tauri::Manager;
use tokio::io::AsyncReadExt;

#[path = "project_extension_modules.rs"]
mod modules;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Action {
    id: String,
    label: String,
    detail: String,
    input: Option<String>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    row_menu: bool,
    #[serde(default)]
    requires_metadata: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    version: u32,
    #[serde(
        default,
        deserialize_with = "manifest_entry",
        skip_serializing_if = "Option::is_none"
    )]
    entry: Option<String>,
    id: String,
    name: String,
    #[serde(default)]
    actions: Vec<Action>,
    refresh_seconds: Option<u32>,
    #[serde(default)]
    refresh_on_settlement: bool,
    #[serde(default)]
    settings: Vec<Setting>,
    observe: Option<String>,
    sidebar: Option<Sidebar>,
    #[serde(default)]
    events: Vec<String>,
    #[serde(default)]
    processes: std::collections::BTreeMap<String, Process>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Sidebar {
    label: String,
    refresh_action: Option<String>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Setting {
    id: String,
    label: String,
    description: String,
    default: Option<String>,
    #[serde(default)]
    choices: Vec<String>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Process {
    executable: String,
    path_setting: String,
}

#[derive(Serialize)]
pub(crate) struct Discovery {
    manifest: Manifest,
    fingerprint: String,
    slot: String,
    trusted: bool,
    #[serde(flatten)]
    code: DisclosedCode,
}
#[derive(Serialize)]
#[serde(untagged)]
enum DisclosedCode {
    // Keep the v1 wire contract, including source: null before approval.
    V1 {
        source: Option<String>,
    },
    V2 {
        #[serde(skip_serializing_if = "Option::is_none")]
        files: Option<modules::Files>,
    },
}
enum Code {
    V1(String),
    V2(modules::Files),
}
struct Bundle {
    manifest: Manifest,
    code: Code,
    fingerprint: String,
}
// A missing entry is valid only on v1. An explicit null is never valid.
fn manifest_entry<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}
fn bounded_file(root: &Path, name: &str, limit: u64) -> Result<Option<String>, String> {
    let path = root.join(name);
    let canonical = match path.canonicalize() {
        Ok(path) => path,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read {name}: {error}")),
    };
    if !canonical.starts_with(root) || !canonical.is_file() {
        return Err(format!("Invalid project extension file: {name}"));
    }
    let file = std::fs::File::open(canonical).map_err(|error| error.to_string())?;
    let mut content = String::new();
    file.take(limit + 1)
        .read_to_string(&mut content)
        .map_err(|error| error.to_string())?;
    if content.len() as u64 > limit || content.contains('\0') {
        return Err(format!(
            "Invalid or oversized project extension file: {name}"
        ));
    }
    Ok(Some(content))
}
fn bundle(root: &Path, slot: &str) -> Result<Option<Bundle>, String> {
    if !identifier(slot) {
        return Err("Invalid extension directory".into());
    }
    let dir = format!(".nimrod/extensions/{slot}");
    let Some(text) = bounded_file(root, &format!("{dir}/extension.json"), 8192)? else {
        return Ok(None);
    };
    let mut manifest: Manifest = serde_json::from_str(&text)
        .map_err(|error| format!("Invalid project extension manifest: {error}"))?;
    match (manifest.version, &mut manifest.entry) {
        (1, None) => (),
        (2, Some(entry)) => *entry = modules::normalize_entry(entry)?,
        (2, None) => return Err("Version 2 requires a module entry".into()),
        _ => return Err("Invalid project extension version or entry".into()),
    }
    let mut ids = std::collections::HashSet::new();
    if !identifier(&manifest.id)
        || slot != manifest.id
        || !matches!(manifest.observe.as_deref(), None | Some("all" | "linked"))
        || manifest.events.len() > 3
        || manifest
            .events
            .iter()
            .any(|event| !matches!(event.as_str(), "opened" | "closed" | "settled"))
        || manifest
            .sidebar
            .as_ref()
            .is_some_and(|view| view.label.trim().is_empty() || view.label.len() > 40)
        || manifest.name.is_empty()
        || manifest.name.len() > 100
        || manifest.actions.len() > 8
        || manifest
            .refresh_seconds
            .is_some_and(|s| !(15..=3600).contains(&s))
        || manifest.actions.iter().any(|action| {
            !identifier(&action.id)
                || !matches!(action.scope.as_deref(), None | Some("session" | "project"))
                || (action.scope.as_deref() == Some("project")
                    && (action.row_menu || action.requires_metadata))
                || !ids.insert(&action.id)
                || action.label.is_empty()
                || action.label.len() > 100
                || action.detail.len() > 240
                || action
                    .input
                    .as_ref()
                    .is_some_and(|text| text.is_empty() || text.len() > 100)
        })
    {
        return Err("Invalid project extension manifest fields".into());
    }
    if let Some(id) = manifest
        .sidebar
        .as_ref()
        .and_then(|view| view.refresh_action.as_ref())
        && !manifest.actions.iter().any(|action| {
            &action.id == id && action.scope.as_deref() == Some("project") && action.input.is_none()
        })
    {
        return Err("sidebar.refreshAction must reference a project action without input".into());
    }
    let mut settings = std::collections::HashSet::new();
    if manifest.settings.len() > 12
        || manifest.settings.iter().any(|item| {
            !identifier(&item.id)
                || !settings.insert(item.id.as_str())
                || item.choices.len() > 32
                || item
                    .choices
                    .iter()
                    .any(|v| v.len() > 1024 || v.contains('\0'))
                || (!item.choices.is_empty()
                    && item
                        .default
                        .as_ref()
                        .is_some_and(|v| !item.choices.contains(v)))
                || item.label.is_empty()
                || item.label.len() > 100
                || item.description.len() > 240
                || item
                    .default
                    .as_ref()
                    .is_some_and(|value| value.len() > 1024 || value.contains('\0'))
        })
        || manifest.processes.len() > 4
        || manifest.processes.keys().any(|id| !identifier(id))
        || manifest.processes.values().any(|process| {
            !identifier(&process.executable)
                || !settings.contains(process.path_setting.as_str())
                || manifest.settings.iter().any(|field| {
                    field.id == process.path_setting
                        && (!field.choices.is_empty()
                            || field
                                .default
                                .as_deref()
                                .is_some_and(|v| !v.is_empty() && !Path::new(v).is_absolute()))
                })
        })
    {
        return Err("Invalid project extension settings or capabilities".into());
    }
    let (code, fingerprint) = if let Some(entry) = &manifest.entry {
        let files = modules::snapshot(&root.join(&dir), entry)?;
        let fingerprint = modules::fingerprint(&text, &files);
        (Code::V2(files), fingerprint)
    } else {
        let source = bounded_file(root, &format!("{dir}/extension.js"), 32768)?
            .ok_or("Missing extension.js")?;
        let mut digest = Sha256::new();
        digest.update(text.as_bytes());
        digest.update([0]);
        digest.update(source.as_bytes());
        (Code::V1(source), format!("{:x}", digest.finalize()))
    };
    Ok(Some(Bundle {
        manifest,
        code,
        fingerprint,
    }))
}
fn project(window: &tauri::Window) -> Result<PathBuf, String> {
    window
        .state::<crate::WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(|| "Open a project first".into())
}
fn trust_key(root: &Path, slot: &str) -> String {
    format!(
        "nimrod.extension-trust.v2:{}",
        serde_json::json!([root, slot])
    )
}
fn trusted(window: &tauri::Window, root: &Path, slot: &str, hash: &str) -> bool {
    window
        .state::<crate::preferences::Preferences>()
        .snapshot()
        .state
        .get(&trust_key(root, slot))
        .and_then(Value::as_str)
        == Some(hash)
}
#[derive(Default, Serialize)]
pub(crate) struct Catalog {
    entries: Vec<Discovery>,
    errors: Vec<String>,
}

fn discover(root: &Path, approved: impl Fn(&str, &str) -> bool) -> Catalog {
    let mut catalog = Catalog::default();
    let mut slots = Vec::new();
    let path = root.join(".nimrod/extensions");
    match path.canonicalize() {
        Ok(dir) if dir.starts_with(root) => match std::fs::read_dir(dir) {
            Ok(entries) => {
                for item in entries {
                    let item = match item {
                        Ok(item) => item,
                        Err(error) => {
                            catalog.errors.push(error.to_string());
                            break;
                        }
                    };
                    let name = item.file_name().to_string_lossy().into_owned();
                    if identifier(&name) && item.file_type().is_ok_and(|t| t.is_dir()) {
                        slots.push(name);
                    }
                }
            }
            Err(error) => catalog.errors.push(error.to_string()),
        },
        Ok(_) => catalog.errors.push("Invalid extensions directory".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
        Err(error) => catalog.errors.push(error.to_string()),
    }
    slots.sort();
    for slot in slots {
        if catalog.entries.len() >= 8 {
            catalog
                .errors
                .push("At most eight project extensions are supported".into());
            break;
        }
        let bundle = match bundle(root, &slot) {
            Ok(Some(bundle)) => bundle,
            Ok(None) => continue,
            Err(error) => {
                catalog.errors.push(format!("{slot}: {error}"));
                continue;
            }
        };
        if catalog
            .entries
            .iter()
            .any(|entry| entry.manifest.id == bundle.manifest.id)
        {
            catalog
                .errors
                .push(format!("Duplicate extension ID: {}", bundle.manifest.id));
            continue;
        }
        let trusted = approved(&slot, &bundle.fingerprint);
        catalog.entries.push(Discovery {
            code: match bundle.code {
                Code::V1(source) => DisclosedCode::V1 {
                    source: trusted.then_some(source),
                },
                Code::V2(files) => DisclosedCode::V2 {
                    files: trusted.then_some(files),
                },
            },
            slot,
            trusted,
            manifest: bundle.manifest,
            fingerprint: bundle.fingerprint,
        });
    }
    catalog
}

#[tauri::command]
pub(crate) async fn discover_project_extension(window: tauri::Window) -> Result<Catalog, String> {
    let root = project(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        discover(&root, |slot, hash| trusted(&window, &root, slot, hash))
    })
    .await
    .map_err(|error| error.to_string())
}

// Re-scan at approval and execution, without blocking the webview or retaining
// source after the comparison. A cancelled caller never launches a process.
async fn current_manifest(
    root: &Path,
    slot: &str,
    fingerprint: &str,
) -> Result<Option<Manifest>, String> {
    let root = root.to_owned();
    let slot = slot.to_owned();
    let fingerprint = fingerprint.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        Ok(bundle(&root, &slot)?
            .filter(|item| item.fingerprint == fingerprint)
            .map(|item| item.manifest))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn trust_project_extension(
    window: tauri::Window,
    slot: String,
    fingerprint: Option<String>,
) -> Result<(), String> {
    let root = project(&window)?;
    let preferences = window.state::<crate::preferences::Preferences>();
    let key = trust_key(&root, &slot);
    if let Some(hash) = fingerprint {
        if current_manifest(&root, &slot, &hash).await?.is_none() {
            return Err("Extension changed; review its files and reload customizations".into());
        }
        preferences.update_state([(key, Value::String(hash))].into_iter().collect())?;
    } else {
        preferences.remove_state(&key)?;
    }
    Ok(())
}
fn settings_key(root: &Path, id: &str) -> String {
    format!(
        "nimrod.extension-settings.v1:{}",
        serde_json::json!([root, id])
    )
}

// Dropping the sender cancels queued work and drops kill_on_drop children.
#[derive(Default)]
pub(crate) struct Activations(std::sync::Mutex<ProcessOwners>);
type ProcessOwners = std::collections::HashMap<(String, String), tokio::sync::watch::Sender<()>>;

pub(crate) fn forget(window: &tauri::Window) {
    window
        .state::<Activations>()
        .0
        .lock()
        .unwrap()
        .retain(|(label, _), _| label != window.label());
}
#[tauri::command]
pub(crate) fn start_extension_processes(
    window: tauri::Window,
    activation: String,
) -> Result<(), String> {
    project(&window)?;
    window.state::<Activations>().0.lock().unwrap().insert(
        (window.label().to_owned(), activation),
        tokio::sync::watch::channel(()).0,
    );
    Ok(())
}
#[tauri::command]
pub(crate) fn stop_extension_processes(window: tauri::Window, activation: String) {
    window
        .state::<Activations>()
        .0
        .lock()
        .unwrap()
        .remove(&(window.label().to_owned(), activation));
}

#[tauri::command]
pub(crate) async fn project_extension_exec(
    window: tauri::Window,
    fingerprint: String,
    slot: String,
    activation: String,
    name: String,
    args: Vec<String>,
) -> Result<Value, String> {
    let root = project(&window)?;
    let mut cancellation = window
        .state::<Activations>()
        .0
        .lock()
        .unwrap()
        .get(&(window.label().to_owned(), activation))
        .ok_or("Extension is inactive")?
        .subscribe();
    if !trusted(&window, &root, &slot, &fingerprint) {
        return Err("Project extension is not approved".into());
    }
    if args.len() > 64
        || args.iter().map(String::len).sum::<usize>() > 128 * 1024
        || args.iter().any(|arg| arg.contains('\0'))
    {
        return Err("Invalid extension subprocess arguments".into());
    }
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let work = tokio::time::timeout(Duration::from_secs(30), async {
        let _slot = SLOTS
            .acquire()
            .await
            .map_err(|_| "Extension subprocess unavailable")?;
        let manifest = current_manifest(&root, &slot, &fingerprint)
            .await?
            .ok_or("Project extension changed; reload customizations")?;
        if !trusted(&window, &root, &slot, &fingerprint) {
            return Err("Project extension approval was removed".into());
        }
        let process = manifest
            .processes
            .get(&name)
            .ok_or("Extension has no subprocess permission")?;
        let snapshot = window.state::<crate::preferences::Preferences>().snapshot();
        let configured = snapshot
            .state
            .get(&settings_key(&root, &manifest.id))
            .and_then(|value| value.get(&process.path_setting))
            .and_then(Value::as_str)
            .or_else(|| {
                manifest
                    .settings
                    .iter()
                    .find(|s| s.id == process.path_setting)?
                    .default
                    .as_deref()
            })
            .filter(|value| !value.is_empty());
        let executable = if let Some(path) = configured {
            let path = Path::new(path);
            if !path.is_absolute() {
                let error = "Set an absolute executable path in Project settings → Extensions";
                return Err(error.into());
            }
            which::which(path)
        } else {
            which::which(&process.executable).or_else(|_| {
                ["/opt/homebrew/bin", "/usr/local/bin"]
                    .into_iter()
                    .find_map(|dir| which::which(Path::new(dir).join(&process.executable)).ok())
                    .ok_or(which::Error::CannotFindBinaryPath)
            })
        }
        .map_err(|_| "Executable not found; check Project settings → Extensions")?;
        run_process(executable, &root, args, 8 * 1024 * 1024)
            .await
            .map_err(str::to_string)
    });
    tokio::select! {
        biased;
        _ = cancellation.changed() => Err("Extension stopped".into()),
        result = work => result.map_err(|_| "Extension subprocess timed out".to_string())?,
    }
}

async fn run_process(
    executable: PathBuf,
    root: &Path,
    args: Vec<String>,
    limit: u64,
) -> Result<Value, &'static str> {
    let mut child = tokio::process::Command::new(executable)
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "Could not start extension subprocess")?;
    let mut output = Vec::new();
    child
        .stdout
        .take()
        .ok_or("Subprocess output unavailable")?
        .take(limit + 1)
        .read_to_end(&mut output)
        .await
        .map_err(|_| "Could not read extension subprocess output")?;
    if output.len() as u64 > limit {
        return Err("Extension subprocess output is too large");
    }
    let status = child
        .wait()
        .await
        .map_err(|_| "Extension subprocess did not finish")?;
    Ok(serde_json::json!({"stdout": String::from_utf8_lossy(&output), "code": status.code()}))
}
#[cfg(test)]
#[path = "project_extensions_tests.rs"]
mod tests;
