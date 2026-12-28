//! Bounded media reads for tool cards and transcript links; no asset protocol access.
use std::{
    fs::OpenOptions,
    io::{Read, Seek, SeekFrom},
    net::{IpAddr, SocketAddr},
    path::{Component, Path, PathBuf},
    time::Duration,
};
use tauri::Manager;

const MAX_BYTES: u64 = 32 * 1024 * 1024;
pub(crate) static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);

#[tauri::command]
pub async fn read_tool_image_preview(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, crate::workspace_windows::WorkspaceWindows>,
    path: String,
    artifact_session: Option<String>,
) -> Result<tauri::ipc::Response, &'static str> {
    if !workspaces
        .directories
        .lock()
        .unwrap()
        .contains_key(window.owner())
    {
        return Err("Image preview unavailable");
    }
    let home = if artifact_session.is_some() {
        Some(
            window
                .path()
                .home_dir()
                .map_err(|_| "Image preview unavailable")?,
        )
    } else {
        None
    };
    let _permit = READS
        .acquire()
        .await
        .map_err(|_| "Image preview unavailable")?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        match (home, artifact_session) {
            (Some(home), Some(session)) => {
                read_image(&antigravity_artifact(&home, &session, path)?)
            }
            (None, None) => read_image(path),
            _ => None,
        }
    })
    .await
    .ok()
    .flatten()
    .map(tauri::ipc::Response::new)
    .ok_or("Image preview unavailable")
}

#[tauri::command]
pub async fn read_transcript_image_preview(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, crate::workspace_windows::WorkspaceWindows>,
    href: String,
    remote: bool,
) -> Result<tauri::ipc::Response, &'static str> {
    read_transcript_media(
        window,
        workspaces,
        href,
        remote,
        raster_tag,
        true,
        "Image preview unavailable",
    )
    .await
}

#[tauri::command]
pub async fn read_transcript_audio(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, crate::workspace_windows::WorkspaceWindows>,
    href: String,
    remote: bool,
) -> Result<tauri::ipc::Response, &'static str> {
    read_transcript_media(
        window,
        workspaces,
        href,
        remote,
        audio_tag,
        false,
        "Audio unavailable",
    )
    .await
}

type MediaTag = fn(&[u8]) -> Option<u8>;

async fn read_transcript_media(
    window: crate::project_owner::ProjectWindow,
    workspaces: tauri::State<'_, crate::workspace_windows::WorkspaceWindows>,
    href: String,
    remote: bool,
    media_tag: MediaTag,
    allow_codex_artifacts: bool,
    unavailable: &'static str,
) -> Result<tauri::ipc::Response, &'static str> {
    let cwd = workspaces
        .directories
        .lock()
        .unwrap()
        .get(window.owner())
        .cloned()
        .ok_or(unavailable)?;
    let bytes = match crate::links::parse_link(&href, &cwd).map_err(|_| unavailable)? {
        crate::links::Link::File { path, .. } if !remote => {
            let _permit = READS.acquire().await.map_err(|_| unavailable)?;
            let home = if allow_codex_artifacts {
                window.path().home_dir().ok()
            } else {
                None
            };
            tauri::async_runtime::spawn_blocking(move || {
                let target = project_media_path(&cwd, &path).or_else(|| {
                    let home = home.as_deref()?;
                    let configured_home = std::env::var_os("CODEX_HOME").map(PathBuf::from);
                    codex_generated_image(home, configured_home.as_deref(), &path)
                })?;
                read_media(&target, media_tag)
            })
            .await
            .ok()
            .flatten()
        }
        crate::links::Link::Web(url) if remote => {
            static FETCHES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
            let _permit = FETCHES.try_acquire().map_err(|_| unavailable)?;
            tokio::time::timeout(Duration::from_secs(12), fetch_public_media(&url, media_tag))
                .await
                .ok()
                .flatten()
        }
        _ => None,
    };
    bytes.map(tauri::ipc::Response::new).ok_or(unavailable)
}

fn project_media_path(cwd: &Path, path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    let root = cwd.canonicalize().ok()?;
    // Resolve directory aliases (e.g. /home vs /var/home) before testing
    // containment. Do not resolve the file itself through an outside directory.
    let parent = path.parent()?.canonicalize().ok()?;
    if !parent.starts_with(&root) {
        return None;
    }
    let target = parent.join(path.file_name()?).canonicalize().ok()?;
    (target != root && target.starts_with(root)).then_some(target)
}

async fn fetch_public_media(raw: &str, media_tag: MediaTag) -> Option<Vec<u8>> {
    use url::Host;
    let mut url = url::Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    url.set_fragment(None);
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none());
    match url.host()? {
        Host::Ipv4(ip) if public_ip(ip.into()) => {}
        Host::Ipv6(ip) if public_ip(ip.into()) => {}
        Host::Domain(domain) if domain.contains('.') => {
            let port = url.port_or_known_default()?;
            let addresses: Vec<SocketAddr> = tokio::net::lookup_host((domain, port))
                .await
                .ok()?
                .collect();
            if addresses.is_empty() || addresses.iter().any(|addr| !public_ip(addr.ip())) {
                return None;
            }
            // Use the vetted addresses for the actual connection, not a second DNS lookup.
            builder = builder.resolve_to_addrs(domain, &addresses);
        }
        _ => return None,
    }
    let mut response = builder.build().ok()?.get(url).send().await.ok()?;
    if !response.status().is_success() || response.content_length().is_some_and(|n| n > MAX_BYTES) {
        return None;
    }
    let mut bytes = vec![0];
    while let Some(chunk) = response.chunk().await.ok()? {
        if (bytes.len() - 1 + chunk.len()) as u64 > MAX_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
        if bytes.len() >= 13 && media_tag(&bytes[1..]).is_none() {
            return None;
        }
    }
    bytes[0] = media_tag(&bytes[1..])?;
    Some(bytes)
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !matches!(
                (a, b, c),
                (0 | 10 | 127 | 224..=255, _, _)
                    | (100, 64..=127, _)
                    | (169, 254, _)
                    | (172, 16..=31, _)
                    | (192, 0, 0 | 2)
                    | (192, 88, 99)
                    | (192, 168, _)
                    | (198, 18 | 19, _)
                    | (198, 51, 100)
                    | (203, 0, 113)
            )
        }
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            // Global unicast only; exclude IETF assignments, docs and 6to4.
            a & 0xe000 == 0x2000
                && a != 0x2002
                && a != 0x3fff
                && !(a == 0x2001 && (b < 0x0200 || b == 0x0db8))
        }
    }
}

fn antigravity_artifact(home: &Path, session: &str, path: &Path) -> Option<PathBuf> {
    let id = uuid::Uuid::parse_str(session).ok()?;
    if id.to_string() != session {
        return None;
    }
    let suffix = Path::new(".gemini")
        .join("antigravity-cli")
        .join("brain")
        .join(session);
    contained_artifact(home, &suffix, path)
}

fn codex_generated_image(
    home: &Path,
    configured_home: Option<&Path>,
    path: &Path,
) -> Option<PathBuf> {
    if let Some(base) = configured_home.filter(|base| base.is_absolute()) {
        contained_artifact(base, Path::new("generated_images"), path)
    } else {
        contained_artifact(home, Path::new(".codex/generated_images"), path)
    }
}

fn contained_artifact(base: &Path, suffix: &Path, path: &Path) -> Option<PathBuf> {
    let root = base.canonicalize().ok()?.join(suffix);
    let lexical_root = base.join(suffix);
    if path.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    let relative = path
        .strip_prefix(&lexical_root)
        .or_else(|_| path.strip_prefix(&root))
        .ok()?;
    if !relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return None;
    }
    // Neither a redirected artifact root nor an escaping file symlink grants access.
    if root.canonicalize().ok()? != root {
        return None;
    }
    let target = root.join(relative).canonicalize().ok()?;
    (target != root && target.starts_with(root)).then_some(target)
}

pub(crate) fn read_image(path: &Path) -> Option<Vec<u8>> {
    read_media(path, raster_tag)
}

fn read_media(path: &Path, media_tag: MediaTag) -> Option<Vec<u8>> {
    if !path.is_absolute() {
        return None;
    }
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)))
    {
        return None;
    }
    // Check before opening, then validate the actual descriptor as well. Nonblocking
    // open prevents hanging on a FIFO swapped in between the two checks on Unix.
    if !path.metadata().ok()?.is_file() {
        return None;
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(nix::libc::O_NONBLOCK);
    }
    let mut file = options.open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || !(12..=MAX_BYTES).contains(&meta.len()) {
        return None;
    }
    let mut header = [0; 12];
    file.read_exact(&mut header).ok()?;
    let tag = media_tag(&header)?;
    file.seek(SeekFrom::Start(0)).ok()?;
    let mut bytes = vec![tag];
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
    // Recheck the bytes returned in case the file was edited concurrently.
    if (bytes.len() - 1) as u64 > MAX_BYTES || media_tag(&bytes[1..]) != Some(tag) {
        return None;
    }
    Some(bytes)
}

// Binary IPC uses one MIME tag byte followed by the original compressed image.
fn raster_tag(bytes: &[u8]) -> Option<u8> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(0)
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some(1)
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(2)
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some(3)
    } else {
        None
    }
}

// The tag selects an audio-only MIME; the webview still validates the codec.
fn audio_tag(bytes: &[u8]) -> Option<u8> {
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE") {
        return Some(0);
    }
    let h = bytes.get(..4)?;
    let id3 = h.starts_with(b"ID3")
        && matches!(h[3], 2..=4)
        && bytes
            .get(6..10)
            .is_some_and(|size| size.iter().all(|b| *b < 128));
    let frame = h[0] == 0xff
        && h[1] & 0xe0 == 0xe0
        && h[1] & 0x18 != 0x08
        && h[1] & 0x06 == 0x02
        && !matches!(h[2] >> 4, 0 | 15)
        && h[2] & 0x0c != 0x0c;
    (id3 || frame).then_some(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_supported_audio_signatures_only() {
        assert_eq!(audio_tag(b"RIFF\x00\x00\x00\x00WAVE"), Some(0));
        assert_eq!(audio_tag(b"\xff\xfb\x90\x00"), Some(1));
        assert_eq!(audio_tag(b"ID3\x04\x00\x00\x00\x00\x00\x10"), Some(1));
        assert_eq!(audio_tag(b"RIFF\x00\x00\x00\x00WEBP"), None);
        assert_eq!(audio_tag(b"\xff\xf1\x50\x80"), None); // AAC ADTS
        assert_eq!(audio_tag(b"ID3"), None);
    }

    #[test]
    fn remote_images_accept_only_public_addresses() {
        for addr in [
            "127.0.0.1",
            "10.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "192.168.0.1",
            "192.0.2.1",
            "198.19.0.1",
            "::1",
            "::ffff:8.8.8.8",
            "fd00::1",
            "fe80::1",
            "2002:7f00:1::",
            "2001:db8::1",
        ] {
            assert!(!public_ip(addr.parse().unwrap()), "{addr}");
        }
        for addr in ["8.8.8.8", "2606:4700::1111"] {
            assert!(public_ip(addr.parse().unwrap()), "{addr}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn project_media_accepts_directory_aliases_without_allowing_escapes() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let home = base.join("real-home");
        let alias = base.join("home");
        let project = home.join("project");
        let image = project.join("Art/front.png");
        let outside = home.join("outside.png");
        std::fs::create_dir_all(image.parent().unwrap()).unwrap();
        std::fs::write(&image, b"fixture").unwrap();
        std::fs::write(&outside, b"fixture").unwrap();
        symlink(&home, &alias).unwrap();
        symlink(&outside, project.join("escape.png")).unwrap();
        symlink(&home, project.join("escape-dir")).unwrap();
        let href = url::Url::from_file_path(alias.join("project/Art/front.png")).unwrap();
        let crate::links::Link::File { path, .. } =
            crate::links::parse_link(href.as_str(), &project).unwrap()
        else {
            panic!("expected a file link");
        };
        assert_eq!(project_media_path(&project, &path), Some(image.clone()));
        assert_eq!(
            project_media_path(&alias.join("project"), &image),
            Some(image)
        );
        assert!(project_media_path(&project, &alias.join("outside.png")).is_none());
        assert!(project_media_path(&project, &project.join("escape.png")).is_none());
        assert!(project_media_path(&project, &project.join("escape-dir/outside.png")).is_none());
        assert!(project_media_path(&project, &project.join("Art/../Art/front.png")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn antigravity_artifacts_stay_inside_the_exact_session_directory() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let id = "aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb";
        let root = home.join(".gemini/antigravity-cli/brain").join(id);
        std::fs::create_dir_all(&root).unwrap();
        let good = root.join("art.jpg");
        let outside = home.join("outside.jpg");
        std::fs::write(&good, b"fixture").unwrap();
        std::fs::write(&outside, b"fixture").unwrap();
        symlink(&outside, root.join("escape.jpg")).unwrap();
        assert_eq!(antigravity_artifact(&home, id, &good), Some(good.clone()));
        assert!(antigravity_artifact(&home, id, &outside).is_none());
        assert!(antigravity_artifact(&home, id, &root.join("escape.jpg")).is_none());
        assert!(
            antigravity_artifact(&home, id, &root.join("../").join(id).join("art.jpg")).is_none()
        );
        assert!(antigravity_artifact(&home, "not-a-session", &good).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn codex_generated_images_allow_home_aliases_but_not_artifact_escapes() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let home = base.join("real-home");
        let alias = base.join("home");
        let root = home.join(".codex/generated_images");
        let image = root.join("thread/art.png");
        let outside = home.join(".codex/private.png");
        std::fs::create_dir_all(image.parent().unwrap()).unwrap();
        std::fs::write(&image, b"fixture").unwrap();
        std::fs::write(&outside, b"fixture").unwrap();
        symlink(&home, &alias).unwrap();
        symlink(&outside, root.join("escape.png")).unwrap();
        assert_eq!(
            codex_generated_image(&alias, None, &image),
            Some(image.clone())
        );
        assert_eq!(
            codex_generated_image(
                &alias,
                None,
                &alias.join(".codex/generated_images/thread/art.png")
            ),
            Some(image.clone())
        );
        assert!(codex_generated_image(&alias, None, &outside).is_none());
        assert!(codex_generated_image(&alias, None, &root.join("escape.png")).is_none());
        assert!(
            codex_generated_image(&alias, None, &root.join("thread/../thread/art.png")).is_none()
        );

        let custom = base.join("custom-codex-home");
        std::fs::create_dir(&custom).unwrap();
        symlink(&root, custom.join("generated_images")).unwrap();
        let custom_image = custom.join("generated_images/thread/art.png");
        assert!(codex_generated_image(&alias, Some(&custom), &custom_image).is_none());
        std::fs::remove_file(custom.join("generated_images")).unwrap();
        std::fs::create_dir_all(custom_image.parent().unwrap()).unwrap();
        std::fs::write(&custom_image, b"fixture").unwrap();
        assert_eq!(
            codex_generated_image(&alias, Some(&custom), &custom_image),
            Some(custom_image)
        );
    }

    #[test]
    fn returns_original_raster_bytes_but_not_other_files_or_urls() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preview");
        let png = b"\x89PNG\r\n\x1a\nfixture";
        std::fs::write(&path, png).unwrap();
        let result = read_image(&path).unwrap();
        assert_eq!(result[0], 0);
        assert_eq!(&result[1..], png);
        std::fs::write(&path, b"<svg>not a raster</svg>").unwrap();
        assert!(read_image(&path).is_none());
        assert!(read_image(dir.path()).is_none());
        assert!(read_image(Path::new("https://example.test/image.png")).is_none());
        OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        assert!(read_image(&path).is_none());
    }
}
