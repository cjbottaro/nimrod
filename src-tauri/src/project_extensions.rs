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

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Action {
    id: String,
    label: String,
    detail: String,
    input: Option<String>,
    row_menu: bool,
    requires_metadata: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    version: u32,
    id: String,
    name: String,
    metadata_key: String,
    actions: Vec<Action>,
    refresh_seconds: Option<u32>,
    refresh_on_settlement: bool,
    #[serde(default)]
    settings: Vec<Setting>,
    process: Option<Process>,
    legacy_metadata_prefix: Option<String>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Setting {
    id: String,
    label: String,
    description: String,
    default: Option<String>,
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
    trusted: bool,
    source: Option<String>,
}
struct Bundle {
    manifest: Manifest,
    source: String,
    fingerprint: String,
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
fn bundle(root: &Path) -> Result<Option<Bundle>, String> {
    let Some(text) = bounded_file(root, ".nimrod/extension.json", 8192)? else {
        return Ok(None);
    };
    let manifest: Manifest = serde_json::from_str(&text)
        .map_err(|error| format!("Invalid project extension manifest: {error}"))?;
    let mut ids = std::collections::HashSet::new();
    if manifest.version != 1
        || !identifier(&manifest.id)
        || manifest.name.is_empty()
        || manifest.name.len() > 100
        || !identifier(&manifest.metadata_key)
        || manifest.actions.len() > 8
        || manifest
            .refresh_seconds
            .is_some_and(|s| !(15..=3600).contains(&s))
        || manifest.actions.iter().any(|action| {
            !identifier(&action.id)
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
    let mut settings = std::collections::HashSet::new();
    if manifest.settings.len() > 12
        || manifest.settings.iter().any(|item| {
            !identifier(&item.id)
                || !settings.insert(item.id.as_str())
                || item.label.is_empty()
                || item.label.len() > 100
                || item.description.len() > 240
                || item
                    .default
                    .as_ref()
                    .is_some_and(|value| value.len() > 1024 || value.contains('\0'))
        })
        || manifest.process.as_ref().is_some_and(|process| {
            !identifier(&process.executable) || !settings.contains(process.path_setting.as_str())
        })
        || manifest
            .legacy_metadata_prefix
            .as_ref()
            .is_some_and(|value| {
                value.len() > 80
                    || !value.strip_suffix(':').is_some_and(|prefix| {
                        !prefix.is_empty()
                            && prefix
                                .bytes()
                                .all(|c| c.is_ascii_alphanumeric() || b".-".contains(&c))
                    })
            })
    {
        return Err("Invalid project extension settings or capabilities".into());
    }
    let source =
        bounded_file(root, ".nimrod/extension.js", 32768)?.ok_or("Missing .nimrod/extension.js")?;
    let mut digest = Sha256::new();
    digest.update(text.as_bytes());
    digest.update([0]);
    digest.update(source.as_bytes());
    let fingerprint = format!("{:x}", digest.finalize());
    Ok(Some(Bundle {
        manifest,
        source,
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
fn trust_key(root: &Path) -> String {
    format!("nimrod.extension-trust.v1:{}", root.display())
}
fn trusted(window: &tauri::Window, root: &Path, hash: &str) -> bool {
    window
        .state::<crate::preferences::Preferences>()
        .snapshot()
        .state
        .get(&trust_key(root))
        .and_then(Value::as_str)
        == Some(hash)
}
#[tauri::command]
pub(crate) fn discover_project_extension(
    window: tauri::Window,
) -> Result<Option<Discovery>, String> {
    let root = project(&window)?;
    Ok(bundle(&root)?.map(|bundle| {
        let trusted = trusted(&window, &root, &bundle.fingerprint);
        Discovery {
            source: trusted.then_some(bundle.source),
            trusted,
            manifest: bundle.manifest,
            fingerprint: bundle.fingerprint,
        }
    }))
}
#[tauri::command]
pub(crate) fn trust_project_extension(
    window: tauri::Window,
    fingerprint: Option<String>,
) -> Result<(), String> {
    let root = project(&window)?;
    let preferences = window.state::<crate::preferences::Preferences>();
    let key = trust_key(&root);
    if let Some(hash) = fingerprint {
        if !bundle(&root)?.is_some_and(|bundle| bundle.fingerprint == hash) {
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

#[tauri::command]
pub(crate) async fn project_extension_exec(
    window: tauri::Window,
    fingerprint: String,
    args: Vec<String>,
) -> Result<Value, String> {
    let root = project(&window)?;
    let bundle = bundle(&root)?
        .filter(|item| item.fingerprint == fingerprint)
        .ok_or("Project extension changed; reload customizations")?;
    if !trusted(&window, &root, &fingerprint) {
        return Err("Project extension is not approved".into());
    }
    let process = bundle
        .manifest
        .process
        .ok_or("Extension has no subprocess permission")?;
    if args.len() > 64
        || args.iter().map(String::len).sum::<usize>() > 128 * 1024
        || args.iter().any(|arg| arg.contains('\0'))
    {
        return Err("Invalid extension subprocess arguments".into());
    }
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    tokio::time::timeout(Duration::from_secs(30), async move {
        let _slot = SLOTS
            .acquire()
            .await
            .map_err(|_| "Extension subprocess unavailable")?;
        if !trusted(&window, &root, &fingerprint) {
            return Err("Project extension approval was removed");
        }
        let snapshot = window.state::<crate::preferences::Preferences>().snapshot();
        let configured = snapshot
            .state
            .get(&settings_key(&root, &bundle.manifest.id))
            .and_then(|value| value.get(&process.path_setting))
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty());
        let executable = if let Some(path) = configured {
            let path = Path::new(path);
            if !path.is_absolute() {
                return Err("Set an absolute executable path in Project settings → Extensions");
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
        let mut child = tokio::process::Command::new(executable)
            .args(args)
            .current_dir(root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| "Could not start extension subprocess")?;
        const LIMIT: u64 = 8 * 1024 * 1024;
        let mut output = Vec::new();
        child
            .stdout
            .take()
            .ok_or("Subprocess output unavailable")?
            .take(LIMIT + 1)
            .read_to_end(&mut output)
            .await
            .map_err(|_| "Could not read extension subprocess output")?;
        if output.len() as u64 > LIMIT {
            return Err("Extension subprocess output is too large");
        }
        let status = child
            .wait()
            .await
            .map_err(|_| "Extension subprocess did not finish")?;
        Ok(serde_json::json!({"stdout": String::from_utf8_lossy(&output), "code": status.code()}))
    })
    .await
    .map_err(|_| "Extension subprocess timed out".to_string())?
    .map_err(str::to_string)
}
