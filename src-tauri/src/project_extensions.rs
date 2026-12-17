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
// A fixed read-only GitHub operation; extensions cannot supply a GraphQL document,
// arbitrary argv, credentials, host, or working directory.
const REVIEW_FIELDS: &str = "state isDraft headRefOid author { login }
  reviews(last: 100) { pageInfo { hasPreviousPage }
    nodes { id state submittedAt commit { oid } body author { login __typename } }
  }";

fn pull_parts(url: &str) -> Option<(&str, &str, i32)> {
    let (repository, number) = url
        .strip_prefix("https://github.com/")?
        .split_once("/pull/")?;
    let (owner, repo) = repository.split_once('/')?;
    if !(1..=39).contains(&owner.len())
        || !(1..=100).contains(&repo.len())
        || matches!(repo, "." | "..")
        || !owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        || !repo
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
    {
        return None;
    }
    Some((owner, repo, number.parse::<i32>().ok().filter(|n| *n > 0)?))
}

#[tauri::command]
pub(crate) async fn project_extension_github_reviews(
    window: tauri::Window,
    fingerprint: String,
    urls: Vec<String>,
) -> Result<Value, String> {
    let root = project(&window)?;
    if !trusted(&window, &root, &fingerprint)
        || !bundle(&root)?.is_some_and(|bundle| bundle.fingerprint == fingerprint)
    {
        return Err("Project extension changed or is not approved; reload customizations".into());
    }
    if urls.is_empty() || urls.len() > 12 {
        return Err("Invalid GitHub review batch size".into());
    }
    let mut query = String::from("query { viewer { login }");
    for (i, url) in urls.iter().enumerate() {
        let (owner, repo, number) = pull_parts(url).ok_or("Invalid GitHub.com pull request URL")?;
        query.push_str(&format!(" p{i}: repository(owner:\"{owner}\",name:\"{repo}\"){{pullRequest(number:{number}){{{REVIEW_FIELDS}}}}}"));
    }
    query.push('}');
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    tokio::time::timeout(Duration::from_secs(30), async move {
        let _slot = SLOTS
            .acquire()
            .await
            .map_err(|_| "GitHub lookup unavailable")?;
        if !trusted(&window, &root, &fingerprint) {
            return Err("Project extension approval was removed".into());
        }
        let gh = which::which("gh")
            .or_else(|_| {
                ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]
                    .into_iter()
                    .find_map(|path| which::which(path).ok())
                    .ok_or(which::Error::CannotFindBinaryPath)
            })
            .map_err(|_| "Install GitHub CLI (gh) and sign in to GitHub.com")?;
        let mut child = tokio::process::Command::new(gh)
            .args([
                "api",
                "graphql",
                "--hostname",
                "github.com",
                "-f",
                &format!("query={query}"),
            ])
            .env("GH_PROMPT_DISABLED", "1")
            .env_remove("GH_DEBUG")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| "Could not run GitHub CLI")?;
        const LIMIT: u64 = 8 * 1024 * 1024;
        let mut output = Vec::new();
        child
            .stdout
            .take()
            .ok_or("GitHub output unavailable")?
            .take(LIMIT + 1)
            .read_to_end(&mut output)
            .await
            .map_err(|_| "Could not read GitHub status")?;
        if output.len() as u64 > LIMIT {
            return Err("GitHub review response is too large".into());
        }
        child
            .wait()
            .await
            .map_err(|_| "GitHub CLI did not finish")?;
        let response: Value = serde_json::from_slice(&output)
            .map_err(|_| "GitHub lookup failed; check gh auth status and repository access")?;
        let data = &response["data"];
        let viewer = data["viewer"]["login"]
            .as_str()
            .ok_or("GitHub lookup failed; check gh auth status and repository access")?;
        let pulls: Vec<_> = (0..urls.len())
            .map(|i| &data[format!("p{i}")]["pullRequest"])
            .collect();
        Ok(serde_json::json!({"viewer": viewer, "pulls": pulls}))
    })
    .await
    .map_err(|_| "GitHub lookup timed out".to_string())?
}
