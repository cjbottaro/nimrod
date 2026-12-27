#![cfg(any(target_os = "macos", target_os = "linux"))]

use std::{fs, path::Path, process::Command};

#[test]
fn absolute_native_cli_reads_its_packaged_skill_without_a_project_or_runtime() {
    let fixture = tempfile::tempdir().unwrap();
    let project = fixture.path().join("unrelated directory");
    fs::create_dir(&project).unwrap();
    let (binary, resources) = if cfg!(target_os = "macos") {
        let contents = fixture.path().join("Moved Nimrod.app/Contents");
        (contents.join("MacOS/nimrod"), contents.join("Resources"))
    } else {
        let directory = fixture.path().join("Nimrod distribution");
        (directory.join("nimrod"), directory)
    };
    fs::create_dir_all(binary.parent().unwrap()).unwrap();
    let built = env!("CARGO_BIN_EXE_nimrod");
    fs::hard_link(built, &binary)
        .or_else(|_| fs::copy(built, &binary).map(|_| ()))
        .unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../.agents/skills/project-extensions/authoring");
    let skill = resources.join("resources/customization/extension-skill");
    fs::create_dir_all(skill.join("references")).unwrap();
    let run = |args: &[&str]| {
        Command::new(&binary)
            .arg("extension")
            .args(args)
            .current_dir(&project)
            .env_remove("DISPLAY")
            .env_remove("WAYLAND_DISPLAY")
            .output()
            .unwrap()
    };
    let assert_bytes = |args: &[&str], expected: &[u8]| {
        let output = run(args);
        assert!(
            output.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(output.stderr.is_empty());
        assert_eq!(output.stdout.as_slice(), expected, "{args:?}");
    };
    for reference in [
        None,
        Some("manifest"),
        Some("lifecycle"),
        Some("sdk"),
        Some("ui"),
        Some("sidebar"),
        Some("actions"),
        Some("settings"),
        Some("processes"),
        Some("cards"),
        Some("layout"),
        Some("styling"),
        Some("themes"),
        Some("examples"),
        Some("testing"),
    ] {
        let file = match reference {
            None => "SKILL.md".to_owned(),
            Some(name) => format!("references/{name}.md"),
        };
        let packaged = skill.join(&file);
        fs::copy(source.join(&file), &packaged).unwrap();
        let expected = fs::read(&packaged).unwrap();
        assert_eq!(expected, fs::read(source.join(file)).unwrap());
        assert_bytes(reference.as_slice(), &expected);
    }

    let raw = "---\r\nname: fixture\r\n---\r\n# Unicode: ü\nNo trailing newline".as_bytes();
    fs::write(skill.join("SKILL.md"), raw).unwrap();
    assert_bytes(&[], raw);
    fs::write(
        skill.join("references/unknown.md"),
        "not an allowed reference",
    )
    .unwrap();
    for args in [
        &["unknown"][..],
        &["../SKILL"],
        &["references/cards"],
        &["/cards"],
        &["cards.md"],
        &[""],
        &["--"],
        &["--help"],
        &["--action"],
        &["cards", "layout"],
    ] {
        let output = run(args);
        assert_eq!(output.status.code(), Some(2), "{args:?}");
        assert!(output.stdout.is_empty());
        let diagnostic = String::from_utf8_lossy(&output.stderr);
        assert!(
            diagnostic.starts_with("nimrod: Unknown extension reference")
                || diagnostic.starts_with("nimrod: Usage:"),
            "{args:?}: {diagnostic}"
        );
    }
    fs::remove_file(skill.join("references/cards.md")).unwrap();
    let missing = run(&["cards"]);
    assert_eq!(missing.status.code(), Some(1));
    assert!(missing.stdout.is_empty());
    assert!(String::from_utf8_lossy(&missing.stderr).contains("Cannot read extension skill"));
}
