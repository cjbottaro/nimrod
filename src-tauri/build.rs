use std::{
    fmt::Write,
    fs,
    path::{Path, PathBuf},
};

fn generate_catalog_theme_ids(root: &Path) {
    let source = root.join("src/themes/catalog.json");
    println!("cargo:rerun-if-changed={}", source.display());
    let json = fs::read_to_string(source).expect("read checked-in theme catalog");

    // Serde skips palettes and provenance without materializing a JSON tree.
    #[derive(serde::Deserialize)]
    struct Catalog {
        version: u32,
        themes: Vec<Theme>,
    }
    #[derive(serde::Deserialize)]
    struct Theme {
        id: String,
    }
    let catalog: Catalog = serde_json::from_str(&json).expect("parse checked-in theme catalog");
    assert_eq!(catalog.version, 1, "unsupported theme catalog version");
    let mut ids = Vec::with_capacity(catalog.themes.len());
    for Theme { id } in catalog.themes {
        assert!(
            id.strip_prefix("catalog-").is_some_and(|suffix| {
                !suffix.is_empty()
                    && suffix
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            }),
            "invalid catalog theme ID: {id}"
        );
        ids.push(id);
    }
    ids.sort_unstable();
    for pair in ids.windows(2) {
        assert!(
            pair[0] != pair[1],
            "duplicate catalog theme ID: {}",
            pair[0]
        );
    }

    let mut output = String::from("&[\n");
    for id in ids {
        writeln!(output, "    {id:?},").unwrap();
    }
    output.push_str("]\n");
    let destination =
        PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("catalog_theme_ids.rs");
    if !fs::read_to_string(&destination).is_ok_and(|existing| existing == output) {
        fs::write(destination, output).expect("write catalog theme IDs");
    }
}

fn matches_target(path: &Path, os: &str, arch: &str) -> bool {
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    if bytes.len() < 64 {
        return false;
    }
    match os {
        "macos" if bytes[..4] == [0xcf, 0xfa, 0xed, 0xfe] => {
            let cpu = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
            cpu == if arch == "aarch64" {
                0x0100_000c
            } else {
                0x0100_0007
            }
        }
        "linux" if bytes[..4] == *b"\x7fELF" => {
            let cpu = u16::from_le_bytes(bytes[18..20].try_into().unwrap());
            cpu == if arch == "aarch64" { 183 } else { 62 }
        }
        "windows" if bytes[..2] == *b"MZ" => {
            let offset = u32::from_le_bytes(bytes[60..64].try_into().unwrap()) as usize;
            let Some(machine) = bytes.get(offset + 4..offset + 6) else {
                return false;
            };
            u16::from_le_bytes(machine.try_into().unwrap())
                == if arch == "aarch64" { 0xaa64 } else { 0x8664 }
        }
        _ => false,
    }
}

fn stage_compiler(manifest: &Path) {
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap();
    let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    assert!(
        ["aarch64", "x86_64"].contains(&arch.as_str()),
        "Install a matching esbuild helper for this target architecture"
    );
    let platform = match os.as_str() {
        "macos" => "darwin",
        "windows" => "win32",
        "linux" => "linux",
        _ => panic!("Unsupported compiler target"),
    };
    let package_arch = if arch == "aarch64" { "arm64" } else { "x64" };
    let mut found: Option<(PathBuf, PathBuf)> = None;
    for root in manifest.ancestors().skip(1) {
        let modules = root.join("node_modules");
        let package = modules.join("esbuild");
        let optional = modules.join(format!("@esbuild/{platform}-{package_arch}"));
        for binary in [
            package.join("bin/esbuild"),
            optional.join(if os == "windows" {
                "esbuild.exe"
            } else {
                "bin/esbuild"
            }),
        ] {
            if matches_target(&binary, &os, &arch) && package.join("LICENSE.md").is_file() {
                found = Some((binary, package));
                break;
            }
        }
        if found.is_some() {
            break;
        }
    }
    let (source, package) = found.expect("Missing target-native esbuild dependency: run npm ci (cross builds need the matching @esbuild target installed locally)");
    println!("cargo:rerun-if-changed={}", source.display());
    println!(
        "cargo:rerun-if-changed={}",
        package.join("package.json").display()
    );
    let directory = manifest.join("resources/plugin-compiler");
    fs::create_dir_all(&directory).unwrap();
    let target = std::env::var("TARGET").unwrap();
    let destination = directory.join(format!(
        "esbuild-{target}{}",
        if os == "windows" { ".exe" } else { "" }
    ));
    fs::copy(&source, &destination).unwrap();
    fs::copy(
        package.join("LICENSE.md"),
        directory.join("LICENSE.esbuild.txt"),
    )
    .unwrap();
    println!(
        "cargo:rustc-env=NIMROD_PLUGIN_COMPILER={}",
        destination.display()
    );
}

fn stage_extension_sdk(root: &Path) {
    // The generator reports its exact inputs as Cargo watch directives on stdout.
    let status = std::process::Command::new("node")
        .arg(root.join("scripts/prepare-extension-sdk.mjs"))
        .arg("--cargo")
        .current_dir(root)
        .status()
        .expect("Node is required to stage the project extension SDK");
    assert!(
        status.success(),
        "Could not stage the project extension SDK (run npm ci if dependencies are missing)"
    );
}

fn source_identity(manifest: &Path) {
    let root = manifest.parent().unwrap_or(manifest);
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .args(args)
            .current_dir(root)
            .output()
            .ok()
            .filter(|output| output.status.success())
            .and_then(|output| String::from_utf8(output.stdout).ok())
    };
    let revision = git(&["rev-parse", "HEAD"])
        .map(|value| value.trim().to_owned())
        .filter(|value| {
            matches!(value.len(), 40 | 64) && value.bytes().all(|c| c.is_ascii_hexdigit())
        })
        .unwrap_or_else(|| "unknown".into());
    let dirty = git(&["status", "--porcelain"]).map(|value| !value.is_empty());
    println!("cargo:rustc-env=NIMROD_SOURCE_REVISION={revision}");
    println!(
        "cargo:rustc-env=NIMROD_SOURCE_DIRTY={}",
        dirty
            .map(|value| value.to_string())
            .unwrap_or_else(|| "unknown".into())
    );
    let built_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    println!("cargo:rustc-env=NIMROD_BUILT_AT_MS={built_at}");
    for path in [
        "src",
        "src-tauri/src",
        "src-tauri/Cargo.toml",
        "src-tauri/Cargo.lock",
        "dist",
    ] {
        println!("cargo:rerun-if-changed={}", root.join(path).display());
    }
    // Worktree .git is a file; resolve the real per-worktree HEAD/index and shared refs.
    for name in ["HEAD", "index", "refs"] {
        if let Some(path) = git(&["rev-parse", "--git-path", name]) {
            println!(
                "cargo:rerun-if-changed={}",
                root.join(path.trim()).display()
            );
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=APPLE_SIGNING_IDENTITY");
    let root = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
        .parent()
        .unwrap()
        .to_path_buf();
    generate_catalog_theme_ids(&root);
    for path in [
        "copilot/bridge.mjs",
        "copilot/configuration.mjs",
        "copilot/config-command.mjs",
        "copilot/command-effects.mjs",
        "copilot/permissions.mjs",
        "copilot/diagnostics.mjs",
        "scripts/prepare-copilot.mjs",
        "claude/bridge.mjs",
        "scripts/prepare-claude.mjs",
        "package-lock.json",
    ] {
        println!("cargo:rerun-if-changed={}", root.join(path).display());
    }
    let status = std::process::Command::new("node")
        .arg(root.join("scripts/prepare-copilot.mjs"))
        .env(
            "NIMROD_COPILOT_TARGET_OS",
            std::env::var("CARGO_CFG_TARGET_OS").unwrap(),
        )
        .env(
            "NIMROD_COPILOT_TARGET_ARCH",
            std::env::var("CARGO_CFG_TARGET_ARCH").unwrap(),
        )
        .current_dir(&root)
        .status()
        .expect("Node is required to stage the bundled Copilot SDK");
    assert!(
        status.success(),
        "Could not stage the pinned Copilot SDK (run npm ci)"
    );
    let status = std::process::Command::new("node")
        .arg(root.join("scripts/prepare-claude.mjs"))
        .current_dir(&root)
        .status()
        .expect("Node is required to stage the bundled Claude Agent SDK");
    assert!(
        status.success(),
        "Could not stage the pinned Claude Agent SDK (run npm ci)"
    );
    stage_extension_sdk(&root);
    source_identity(&PathBuf::from(
        std::env::var_os("CARGO_MANIFEST_DIR").unwrap(),
    ));
    stage_compiler(&PathBuf::from(
        std::env::var_os("CARGO_MANIFEST_DIR").unwrap(),
    ));
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/macos_blur.m");
        println!("cargo:rerun-if-changed=src/macos_blur.h");
        cc::Build::new()
            .file("src/macos_blur.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("nimrod_macos_blur");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
    }
    tauri_build::build();
}
