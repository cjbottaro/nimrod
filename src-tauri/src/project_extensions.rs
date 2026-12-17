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
use tokio::io::{AsyncReadExt, AsyncWriteExt};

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
}
#[derive(Serialize)]
pub(crate) struct Discovery {
    manifest: Manifest,
    fingerprint: String,
    trusted: bool,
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
    let source =
        bounded_file(root, ".nimrod/extension.py", 32768)?.ok_or("Missing .nimrod/extension.py")?;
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
    Ok(bundle(&root)?.map(|bundle| Discovery {
        trusted: trusted(&window, &root, &bundle.fingerprint),
        manifest: bundle.manifest,
        fingerprint: bundle.fingerprint,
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
#[tauri::command]
pub(crate) async fn run_project_extension(
    window: tauri::Window,
    fingerprint: String,
    request: Value,
) -> Result<Value, String> {
    let root = project(&window)?;
    let bundle = bundle(&root)?
        .filter(|bundle| bundle.fingerprint == fingerprint)
        .ok_or("Extension changed; reload and approve it again")?;
    if !trusted(&window, &root, &fingerprint) {
        return Err("Project extension is not approved".into());
    }
    let input = serde_json::to_vec(&request).map_err(|error| error.to_string())?;
    if input.len() > 128 * 1024 {
        return Err("Project extension request is too large".into());
    }
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    tokio::time::timeout(Duration::from_secs(35), async move {
        let _slot = SLOTS
            .acquire()
            .await
            .map_err(|_| "Project extension unavailable")?;
        if !trusted(&window, &root, &fingerprint) {
            return Err("Project extension approval was removed".into());
        }
        let python = which::which("python3")
            .or_else(|_| {
                [
                    "/opt/homebrew/bin/python3",
                    "/usr/local/bin/python3",
                    "/usr/bin/python3",
                ]
                .into_iter()
                .find_map(|path| which::which(path).ok())
                .ok_or(which::Error::CannotFindBinaryPath)
            })
            .map_err(|_| "Install Python 3 to run project extensions")?;
        // Execute the exact approved bytes, not a script path reopened by the interpreter.
        let mut child = tokio::process::Command::new(python)
            .args(["-I", "-c", &bundle.source])
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| "Could not start project extension")?;
        let mut stdin = child.stdin.take().ok_or("Extension input unavailable")?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or("Extension output unavailable")?
            .take(128 * 1024 + 1);
        let mut output = Vec::new();
        tokio::try_join!(
            async {
                stdin.write_all(&input).await?;
                stdin.shutdown().await
            },
            stdout.read_to_end(&mut output)
        )
        .map_err(|_| "Could not exchange data with project extension")?;
        if output.len() > 128 * 1024 {
            return Err("Project extension output is too large".into());
        }
        if !child
            .wait()
            .await
            .map_err(|_| "Project extension did not finish")?
            .success()
        {
            return Err("Project extension exited unsuccessfully".into());
        }
        serde_json::from_slice(&output)
            .map_err(|_| "Project extension returned invalid JSON".into())
    })
    .await
    .map_err(|_| "Project extension timed out".to_string())?
}
