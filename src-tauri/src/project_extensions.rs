use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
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
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    entry: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    contributes: Option<Contributions>,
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Contributions {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    styles: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    themes: Vec<String>,
    #[serde(
        default,
        deserialize_with = "enabled",
        skip_serializing_if = "Option::is_none"
    )]
    cards: Option<bool>,
    #[serde(
        default,
        deserialize_with = "enabled",
        skip_serializing_if = "Option::is_none"
    )]
    layout: Option<bool>,
    #[serde(
        default,
        deserialize_with = "enabled",
        skip_serializing_if = "Option::is_none"
    )]
    project_bar: Option<bool>,
}

impl Manifest {
    fn data_only(&self) -> bool {
        self.contributes.as_ref().is_some_and(|c| {
            (!c.styles.is_empty() || !c.themes.is_empty())
                && c.cards.is_none()
                && c.layout.is_none()
                && c.project_bar.is_none()
        }) && self.actions.is_empty()
            && self.events.is_empty()
            && self.sidebar.is_none()
            && self.refresh_seconds.is_none()
            && !self.refresh_on_settlement
            && self.observe.is_none()
            && self.settings.is_empty()
            && self.processes.is_empty()
    }
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Sidebar {
    label: String,
    refresh_action: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    search: bool,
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
    #[serde(skip_serializing_if = "Scope::is_project")]
    scope: Scope,
    trusted: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    denied: bool,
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
// Optional declarations may be omitted, but not explicitly null.
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

fn enabled<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<bool>, D::Error> {
    if bool::deserialize(d)? {
        Ok(Some(true))
    } else {
        Err(serde::de::Error::custom(
            "Expected true or omit the contribution",
        ))
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Scope {
    Project,
    Global,
}

impl Scope {
    fn is_project(&self) -> bool {
        *self == Self::Project
    }

    fn directory(self) -> &'static str {
        match self {
            Self::Project => ".nimrod/extensions",
            Self::Global => "extensions",
        }
    }

    fn slot(self, id: &str) -> String {
        match self {
            Self::Project => id.to_owned(),
            Self::Global => format!("global:{id}"),
        }
    }
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}
pub(crate) fn is_extension_theme_id(value: &str) -> bool {
    value
        .strip_prefix("extension:")
        .and_then(|id| id.split_once(':'))
        .is_some_and(|(id, path)| identifier(id) && modules::is_normalized_theme_path(path))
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
fn bundle(root: &Path, scope: Scope, id: &str) -> Result<Option<Bundle>, String> {
    if !identifier(id) {
        return Err("Invalid extension directory".into());
    }
    let dir = format!("{}/{id}", scope.directory());
    let Some(text) = bounded_file(root, &format!("{dir}/extension.json"), 8192)? else {
        return Ok(None);
    };
    let mut manifest: Manifest = serde_json::from_str(&text)
        .map_err(|error| format!("Invalid project extension manifest: {error}"))?;
    match manifest.version {
        1 if manifest.entry.is_none() && manifest.contributes.is_none() => (),
        2 => {
            if let Some(entry) = &mut manifest.entry {
                *entry = modules::normalize_entry(entry)?;
            } else if !manifest.data_only() {
                return Err("Only style and theme contributions can omit a version 2 entry".into());
            }
        }
        _ => return Err("Invalid extension version, entry or contributions".into()),
    }
    let mut ids = std::collections::HashSet::new();
    if !identifier(&manifest.id)
        || id != manifest.id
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
    let (code, fingerprint) = if manifest.version == 2 {
        let files = modules::snapshot(&root.join(&dir), &mut manifest)?;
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
fn project(window: &crate::project_owner::ProjectWindow) -> Result<PathBuf, String> {
    window
        .state::<crate::WorkspaceWindows>()
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or_else(|| "Open a project first".into())
}
fn trust_key(root: &Path, slot: &str) -> String {
    format!(
        "nimrod.extension-trust.v2:{}",
        serde_json::json!([root, slot])
    )
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Decision {
    Approved,
    Denied,
    Undecided,
}

impl From<bool> for Decision {
    fn from(approved: bool) -> Self {
        if approved {
            Self::Approved
        } else {
            Self::Undecided
        }
    }
}

fn read_decision(value: Option<&Value>, hash: &str) -> Decision {
    match value.and_then(Value::as_str) {
        Some("approved") => Decision::Approved,
        Some("denied") => Decision::Denied,
        // Legacy approvals granted access to this snapshot only.
        Some(previous) if previous == hash => Decision::Approved,
        _ => Decision::Undecided,
    }
}

fn decision(
    snapshot: &crate::preferences::Snapshot,
    root: &Path,
    slot: &str,
    hash: &str,
) -> Decision {
    read_decision(snapshot.state.get(&trust_key(root, slot)), hash)
}

fn trusted(snapshot: &crate::preferences::Snapshot, root: &Path, slot: &str, hash: &str) -> bool {
    decision(snapshot, root, slot, hash) == Decision::Approved
}
#[derive(Default, Serialize)]
pub(crate) struct Catalog {
    entries: Vec<Discovery>,
    errors: Vec<String>,
}

const MAX_PER_SCOPE: usize = 8;

fn installed(root: &Path, scope: Scope) -> Result<BTreeSet<String>, String> {
    let dir = match root.join(scope.directory()).canonicalize() {
        Ok(dir) if dir.starts_with(root) => dir,
        Ok(_) => return Err("Invalid extensions directory".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeSet::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut ids = BTreeSet::new();
    for item in std::fs::read_dir(dir).map_err(|error| error.to_string())? {
        let item = item.map_err(|error| error.to_string())?;
        let name = item.file_name().to_string_lossy().into_owned();
        if identifier(&name)
            && item.file_type().is_ok_and(|t| t.is_dir())
            && item
                .path()
                .join("extension.json")
                .try_exists()
                .unwrap_or(true)
        {
            ids.insert(name);
        }
    }
    Ok(ids)
}

// Resolve slots from the two exact installation directories, never from a
// caller-supplied path. A conflicting ID is unavailable in *both* scopes,
// including when a second installation appears after discovery.
fn scan_packages(
    project: &Path,
    settings_path: &Path,
    only_slot: Option<&str>,
    mut visit: impl FnMut(Scope, String, Bundle),
) -> Vec<String> {
    let mut errors = Vec::new();
    let mut local = installed(project, Scope::Project).unwrap_or_else(|error| {
        errors.push(format!("Project extensions: {error}"));
        BTreeSet::new()
    });
    let config = settings_path
        .parent()
        .and_then(|path| match path.canonicalize() {
            Ok(root) => Some(root),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => {
                errors.push(format!("Global extensions: {error}"));
                None
            }
        });
    let mut global = config.as_deref().map_or_else(BTreeSet::new, |root| {
        installed(root, Scope::Global).unwrap_or_else(|error| {
            errors.push(format!("Global extensions: {error}"));
            BTreeSet::new()
        })
    });
    local.retain(|id| {
        if !global.remove(id) {
            return true;
        }
        errors.push(format!(
            "Duplicate extension ID '{id}' in project and global extensions. Remove one installation or rename its folder and manifest ID, then reload customizations."
        ));
        false
    });

    let target = only_slot.map(|slot| match slot.strip_prefix("global:") {
        Some(id) => (Scope::Global, id),
        None => (Scope::Project, slot),
    });
    for (scope, root, mut ids) in [
        (Scope::Project, Some(project), local),
        (Scope::Global, config.as_deref(), global),
    ] {
        let Some(root) = root else { continue };
        if let Some((target_scope, id)) = target {
            if scope != target_scope || !ids.contains(id) {
                continue;
            }
            // Usually only the target needs a snapshot. For an overfull
            // installation, count valid predecessors just as discovery does.
            if ids.iter().take(MAX_PER_SCOPE).any(|name| name == id) {
                ids.retain(|name| name == id);
            }
        }
        let mut count = 0;
        for id in ids {
            if count == MAX_PER_SCOPE {
                let label = if scope.is_project() {
                    "project"
                } else {
                    "global"
                };
                errors.push(format!("At most eight {label} extensions are supported"));
                break;
            }
            let slot = scope.slot(&id);
            let selected = only_slot.is_none_or(|target| slot == target);
            match bundle(root, scope, &id) {
                Ok(Some(bundle)) => {
                    count += 1;
                    if selected {
                        visit(scope, slot, bundle);
                    }
                }
                Ok(None) => (),
                Err(error) => errors.push(format!("{slot}: {error}")),
            }
            if selected && only_slot.is_some() {
                break;
            }
        }
    }
    errors
}

fn discover<D: Into<Decision>>(
    root: &Path,
    settings_path: &Path,
    decide: impl Fn(&str, &str) -> D,
) -> Catalog {
    let mut entries = Vec::new();
    let errors = scan_packages(root, settings_path, None, |scope, slot, bundle| {
        let decision = decide(&slot, &bundle.fingerprint).into();
        let trusted = decision == Decision::Approved;
        entries.push(Discovery {
            scope,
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
            denied: decision == Decision::Denied,
            manifest: bundle.manifest,
            fingerprint: bundle.fingerprint,
        });
    });
    Catalog { entries, errors }
}

#[tauri::command]
pub(crate) async fn discover_project_extension(
    window: crate::project_owner::ProjectWindow,
) -> Result<Catalog, String> {
    let root = project(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let preferences = window.state::<crate::preferences::Preferences>();
        let settings_path = preferences.snapshot().settings_path;
        discover(&root, &settings_path, |slot, hash| {
            decision(&preferences.snapshot(), &root, slot, hash)
        })
    })
    .await
    .map_err(|error| error.to_string())
}

// Re-scan at approval and execution, without blocking the webview or retaining
// source after the comparison. A cancelled caller never launches a process.
async fn current_manifest(
    root: &Path,
    settings_path: PathBuf,
    slot: &str,
    fingerprint: &str,
) -> Result<Option<Manifest>, String> {
    let root = root.to_owned();
    let slot = slot.to_owned();
    let fingerprint = fingerprint.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let mut found = None;
        scan_packages(&root, &settings_path, Some(&slot), |_, _, bundle| {
            if bundle.fingerprint == fingerprint {
                found = Some(bundle.manifest);
            }
        });
        found
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn trust_project_extension(
    window: crate::project_owner::ProjectWindow,
    slot: String,
    fingerprint: String,
    approve: bool,
) -> Result<(), String> {
    let root = project(&window)?;
    let preferences = window.state::<crate::preferences::Preferences>();
    if !identifier(slot.strip_prefix("global:").unwrap_or(&slot)) {
        return Err("Invalid extension slot".into());
    }
    if approve
        && current_manifest(
            &root,
            preferences.snapshot().settings_path,
            &slot,
            &fingerprint,
        )
        .await?
        .is_none()
    {
        return Err("Extension changed; review its files and reload customizations".into());
    }
    let key = trust_key(&root, &slot);
    let value = Value::String(if approve { "approved" } else { "denied" }.into());
    preferences.update_state([(key, value)].into_iter().collect())?;
    Ok(())
}
fn settings_key(root: &Path, slot: &str) -> String {
    format!(
        "nimrod.extension-settings.v1:{}",
        serde_json::json!([root, slot])
    )
}

// Dropping the sender cancels queued work and drops kill_on_drop children.
#[derive(Default)]
pub(crate) struct Activations(std::sync::Mutex<ProcessOwners>);
type ProcessOwners = std::collections::HashMap<(String, String), tokio::sync::watch::Sender<()>>;

pub(crate) fn forget(window: &tauri::Window) {
    forget_owner(window.app_handle(), window.label());
}
pub(crate) fn forget_owner(app: &tauri::AppHandle, owner: &str) {
    app.state::<Activations>()
        .0
        .lock()
        .unwrap()
        .retain(|(label, _), _| label != owner);
}
#[tauri::command]
pub(crate) fn start_extension_processes(
    window: crate::project_owner::ProjectWindow,
    activation: String,
) -> Result<(), String> {
    project(&window)?;
    let activations = window.state::<Activations>();
    let mut owners = activations.0.lock().unwrap();
    if !window.live() {
        return Err("Project is closing".into());
    }
    owners.insert(
        (window.owner().to_owned(), activation),
        tokio::sync::watch::channel(()).0,
    );
    Ok(())
}
#[tauri::command]
pub(crate) fn stop_extension_processes(
    window: crate::project_owner::ProjectWindow,
    activation: String,
) {
    window
        .state::<Activations>()
        .0
        .lock()
        .unwrap()
        .remove(&(window.owner().to_owned(), activation));
}

#[tauri::command]
pub(crate) async fn project_extension_exec(
    window: crate::project_owner::ProjectWindow,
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
        .get(&(window.owner().to_owned(), activation))
        .ok_or("Extension is inactive")?
        .subscribe();
    let preferences = window.state::<crate::preferences::Preferences>();
    let settings_path = {
        let snapshot = preferences.snapshot();
        if !trusted(&snapshot, &root, &slot, &fingerprint) {
            return Err("Project extension is not approved".into());
        }
        snapshot.settings_path
    };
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
        let manifest = current_manifest(&root, settings_path, &slot, &fingerprint)
            .await?
            .ok_or("Project extension changed; reload customizations")?;
        let snapshot = preferences.snapshot();
        if !trusted(&snapshot, &root, &slot, &fingerprint) {
            return Err("Project extension approval was removed".into());
        }
        let process = manifest
            .processes
            .get(&name)
            .ok_or("Extension has no subprocess permission")?;
        let configured = snapshot
            .state
            .get(&settings_key(&root, &slot))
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
