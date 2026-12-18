//! Version 2 approvals cover the complete module tree, not just reachable imports.
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Read,
    path::Path,
};

pub(super) type Files = BTreeMap<String, String>;
const MAX_FILES: usize = 128;
const MAX_FILE_BYTES: usize = 256 * 1024;
const MAX_TOTAL_BYTES: usize = 1024 * 1024;
const MAX_ENTRIES: usize = 2048;
const MAX_DEPTH: usize = 12;
const MAX_PATH_BYTES: usize = 512;

// A single spelling across filesystems and the browser's module resolver. Never
// interpret a URL, platform path, percent escape or dot segment as a filename.
fn safe_component(name: &str) -> bool {
    !name.is_empty()
        && !name.ends_with('.')
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn excluded(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

fn script(name: &str) -> bool {
    !name.ends_with(".d.ts")
        && matches!(
            name.rsplit_once('.'),
            Some((_, "js" | "jsx" | "ts" | "tsx"))
        )
}

fn normalize_path(raw: &str) -> Result<String, String> {
    let path = raw.strip_prefix("./").unwrap_or(raw);
    let mut parts = path.split('/');
    let file = parts.next_back().unwrap_or_default();
    if path.len() > MAX_PATH_BYTES
        || !safe_component(file)
        || parts.clone().count() > MAX_DEPTH
        || parts.any(|part| excluded(part) || !safe_component(part))
    {
        return Err(format!("Invalid package-relative extension path: {raw}"));
    }
    Ok(path.to_owned())
}

pub(super) fn is_normalized_theme_path(raw: &str) -> bool {
    raw.ends_with(".theme.json")
        && !raw.rsplit('/').next().is_some_and(excluded)
        && normalize_path(raw).is_ok_and(|normalized| normalized == raw)
}

pub(super) fn normalize_entry(raw: &str) -> Result<String, String> {
    let path = normalize_path(raw)?;
    if !script(&path) {
        return Err("Expected a relative .js, .jsx, .ts or .tsx extension entry".into());
    }
    Ok(path)
}

fn check_path(path: &Path) -> Result<(), String> {
    // The installation root is canonical. Reject links even when they lead
    // back inside this extension (including links above the slot directory).
    if path.canonicalize().map_err(|e| e.to_string())? != path {
        return Err(format!("Symlink in project extension: {}", path.display()));
    }
    Ok(())
}

fn read_module(path: &Path, limit: usize) -> Result<String, String> {
    check_path(path)?;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(nix::libc::O_NOFOLLOW | nix::libc::O_NONBLOCK | nix::libc::O_CLOEXEC);
    }
    let file = options.open(path).map_err(|e| e.to_string())?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Expected a regular extension module".into());
    }
    let mut content = String::new();
    file.take(limit as u64 + 1)
        .read_to_string(&mut content)
        .map_err(|e| e.to_string())?;
    if content.len() > limit || content.contains('\0') {
        return Err("Invalid module or extension size limit exceeded".into());
    }
    Ok(content)
}

#[derive(Default)]
struct Scan {
    entries: usize,
    bytes: usize,
    files: Files,
}

impl Scan {
    fn visit(&mut self, dir: &Path, prefix: &str, depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err(format!("Extension exceeds {MAX_DEPTH} directory levels"));
        }
        check_path(dir)?;
        let mut names = HashSet::new();
        for item in fs::read_dir(dir).map_err(|e| e.to_string())? {
            self.entries += 1;
            if self.entries > MAX_ENTRIES {
                return Err(format!("Extension exceeds {MAX_ENTRIES} directory entries"));
            }
            let item = item.map_err(|e| e.to_string())?;
            let kind = item.file_type().map_err(|e| e.to_string())?;
            let name = item
                .file_name()
                .into_string()
                .map_err(|_| "Invalid extension filename")?;
            if kind.is_symlink() {
                return Err(format!("Symlink in project extension: {prefix}{name}"));
            }
            if kind.is_dir() {
                if excluded(&name) {
                    continue;
                }
            } else if !script(&name) && !name.ends_with(".css") && !name.ends_with(".theme.json") {
                continue;
            }
            let key = format!("{prefix}{name}");
            if key.len() > MAX_PATH_BYTES
                || !safe_component(&name)
                || !names.insert(name.to_ascii_lowercase())
            {
                return Err(format!("Invalid or ambiguous extension path: {key}"));
            }
            if kind.is_dir() {
                self.visit(&item.path(), &format!("{key}/"), depth + 1)?;
                continue;
            }
            if !kind.is_file() {
                return Err(format!("Not a regular extension module: {key}"));
            }
            if self.files.len() >= MAX_FILES {
                return Err(format!("Extension exceeds {MAX_FILES} modules"));
            }
            let limit = MAX_FILE_BYTES.min(MAX_TOTAL_BYTES - self.bytes);
            let content = read_module(&item.path(), limit).map_err(|e| format!("{key}: {e}"))?;
            self.bytes += content.len();
            self.files.insert(key, content);
        }
        Ok(())
    }
}

pub(super) fn snapshot(dir: &Path, manifest: &mut super::Manifest) -> Result<Files, String> {
    check_path(&dir.join("extension.json"))?;
    let mut scan = Scan::default();
    scan.visit(dir, "", 0)?;
    if let Some(entry) = &manifest.entry
        && !scan.files.contains_key(entry)
    {
        return Err(format!("Missing extension entry: {entry}"));
    }
    if let Some(contributes) = &mut manifest.contributes {
        for (paths, suffix) in [
            (&mut contributes.styles, ".css"),
            (&mut contributes.themes, ".theme.json"),
        ] {
            for path in paths {
                *path = normalize_path(path)?;
                if !path.ends_with(suffix) {
                    return Err(format!("Expected a {suffix} extension file: {path}"));
                }
                let source = scan
                    .files
                    .get(path.as_str())
                    .ok_or_else(|| format!("Missing extension file: {path}"))?;
                if suffix == ".theme.json" {
                    serde_json::from_str::<serde_json::Value>(source)
                        .map_err(|error| format!("Invalid theme JSON in {path}: {error}"))?;
                }
            }
        }
    }
    Ok(scan.files)
}

pub(super) fn fingerprint(manifest: &str, files: &Files) -> String {
    fn frame(digest: &mut Sha256, value: &str) {
        digest.update((value.len() as u64).to_be_bytes());
        digest.update(value.as_bytes());
    }
    let mut digest = Sha256::new();
    digest.update(b"\0nimrod.project-extension.v2\0");
    frame(&mut digest, manifest);
    for (path, content) in files {
        frame(&mut digest, path);
        frame(&mut digest, content);
    }
    format!("{:x}", digest.finalize())
}
