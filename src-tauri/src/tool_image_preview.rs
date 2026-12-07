//! Read original raster bytes for local image tool cards; no URL/asset protocol access.
use std::{
    fs::OpenOptions,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

const MAX_BYTES: u64 = 32 * 1024 * 1024;
static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);

#[tauri::command]
pub async fn read_tool_image_preview(
    window: tauri::Window,
    workspaces: tauri::State<'_, crate::workspace_windows::WorkspaceWindows>,
    path: String,
) -> Result<tauri::ipc::Response, &'static str> {
    if !workspaces.directories.lock().unwrap().contains_key(window.label()) {
        return Err("Image preview unavailable");
    }
    let _permit = READS.acquire().await.map_err(|_| "Image preview unavailable")?;
    tauri::async_runtime::spawn_blocking(move || read_image(Path::new(&path)))
        .await
        .ok()
        .flatten()
        .map(tauri::ipc::Response::new)
        .ok_or("Image preview unavailable")
}

fn read_image(path: &Path) -> Option<Vec<u8>> {
    if !path.is_absolute() {
        return None;
    }
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))) {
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
    let tag = raster_tag(&header)?;
    file.seek(SeekFrom::Start(0)).ok()?;
    let mut bytes = vec![tag];
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
    // Recheck the bytes returned in case the file was edited concurrently.
    if (bytes.len() - 1) as u64 > MAX_BYTES || raster_tag(&bytes[1..]) != Some(tag) {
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

#[cfg(test)]
mod tests {
    use super::*;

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
        OpenOptions::new().write(true).open(&path).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert!(read_image(&path).is_none());
    }
}
