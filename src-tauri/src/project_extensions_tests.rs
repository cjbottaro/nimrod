use super::*;
use std::fs;

fn install(root: &Path, id: &str, fields: Value) -> PathBuf {
    install_at(&root.join(".nimrod/extensions"), id, fields)
}

fn install_at(extensions: &Path, id: &str, fields: Value) -> PathBuf {
    let dir = extensions.join(id);
    fs::create_dir_all(&dir).unwrap();
    let mut manifest = serde_json::json!({"version":1,"id":id,"name":id});
    manifest
        .as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    fs::write(dir.join("extension.json"), manifest.to_string()).unwrap();
    fs::write(
        dir.join("extension.js"),
        "export function activate(){return {}}",
    )
    .unwrap();
    dir
}

fn bundle(root: &Path, id: &str) -> Result<Option<Bundle>, String> {
    super::bundle(root, Scope::Project, id)
}

fn discover(root: &Path, approved: impl Fn(&str, &str) -> bool) -> Catalog {
    super::discover(root, &root.join("config/settings.json"), approved)
}

#[test]
fn discovery_is_independent_ordered_and_requires_current_approval() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    assert!(discover(&root, |_, _| true).entries.is_empty());
    let b = install(&root, "b", serde_json::json!({}));
    install(&root, "a", serde_json::json!({}));
    install(&root, "invalid", serde_json::json!({"id":"different"}));
    let initial = discover(&root, |_, _| false);
    assert_eq!(initial.errors.len(), 1);
    assert_eq!(initial.entries.len(), 2);
    for item in &initial.entries {
        let wire = serde_json::to_value(item).unwrap();
        assert!(wire.get("scope").is_none());
        assert!(wire["manifest"].get("contributes").is_none());
        assert_eq!(wire.get("source"), Some(&Value::Null));
        assert!(wire.get("files").is_none());
        assert!(wire["manifest"].get("entry").is_none());
    }
    assert_eq!(initial.entries[0].slot, "a");
    let approved = |slot: &str, hash: &str| slot == "b" && initial.entries[1].fingerprint == hash;
    let trusted = discover(&root, approved);
    let wire = serde_json::to_value(&trusted.entries[1]).unwrap();
    let source = fs::read(b.join("extension.js")).unwrap();
    let mut legacy = Sha256::new();
    legacy.update(fs::read(b.join("extension.json")).unwrap());
    legacy.update([0]);
    legacy.update(&source);
    assert_eq!(wire["fingerprint"], format!("{:x}", legacy.finalize()));
    assert_eq!(wire["source"], String::from_utf8(source).unwrap());
    assert!(wire.get("files").is_none());
    assert!(wire["manifest"].get("entry").is_none());
    fs::write(b.join("extension.js"), "changed").unwrap();
    assert!(!discover(&root, approved).entries[1].trusted);
    install(&root, "b", serde_json::json!({"name":"renamed"}));
    assert!(!discover(&root, approved).entries[1].trusted);
    assert_ne!(trust_key(&root, "a"), trust_key(&root, "b"));
}

#[test]
fn explicit_decisions_survive_edits_without_broadening_legacy_approval() {
    let root = tempfile::tempdir().unwrap();
    let dir = install(root.path(), "alpha", serde_json::json!({}));
    let settings = root.path().join("config/settings.json");
    let legacy = Value::String(
        discover(root.path(), |_, _| false).entries[0]
            .fingerprint
            .clone(),
    );
    assert_eq!(
        read_decision(Some(&legacy), legacy.as_str().unwrap()),
        Decision::Approved
    );
    fs::write(
        dir.join("extension.js"),
        "export function activate(){return { /* changed */ }}",
    )
    .unwrap();
    for (value, expected) in [
        (legacy, Decision::Undecided),
        (serde_json::json!("approved"), Decision::Approved),
        (serde_json::json!("denied"), Decision::Denied),
    ] {
        let catalog = super::discover(root.path(), &settings, |_, hash| {
            read_decision(Some(&value), hash)
        });
        let item = &catalog.entries[0];
        assert_eq!(item.trusted, expected == Decision::Approved);
        assert_eq!(item.denied, expected == Decision::Denied);
        assert_eq!(
            matches!(&item.code, DisclosedCode::V1 { source: Some(_) }),
            item.trusted
        );
    }
}

#[test]
fn sidebar_refresh_requires_an_input_free_project_action() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let action =
        serde_json::json!({"id":"sync","label":"Refresh","detail":"Update","scope":"project"});
    let sidebar = serde_json::json!({"label":"Inbox","refreshAction":"sync"});
    install(
        &root,
        "example",
        serde_json::json!({"sidebar":sidebar,"actions":[action]}),
    );
    assert!(bundle(&root, "example").unwrap().is_some());
    let mut session = action.clone();
    session["scope"] = "session".into();
    let mut input = action;
    input["input"] = "Value".into();
    for actions in [vec![], vec![session], vec![input]] {
        install(
            &root,
            "example",
            serde_json::json!({"sidebar":sidebar,"actions":actions}),
        );
        assert!(bundle(&root, "example").is_err());
    }
}

#[test]
fn validates_contributions_and_file_bounds() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let action = serde_json::json!({"id":"run","label":"Run","detail":"Run"});
    for fields in [
        serde_json::json!({"actions":[action,action]}),
        serde_json::json!({"actions":[{"id":"run","label":"Run","detail":"Run","scope":"project","rowMenu":true}]}),
        serde_json::json!({"processes":{"tool":{"executable":"example","pathSetting":"missing"}}}),
        serde_json::json!({"events":["unknown"]}),
        serde_json::json!({"entry":"extension.js"}),
        serde_json::json!({"entry":null}),
        serde_json::json!({"version":3,"entry":"extension.js"}),
        serde_json::json!({"refreshSeconds":14}),
    ] {
        install(&root, "example", fields);
        assert!(bundle(&root, "example").is_err());
    }
    let path = install(&root, "example", serde_json::json!({"actions":[action]}));
    assert!(bundle(&root, "example").unwrap().is_some());
    fs::write(path.join("extension.js"), "x".repeat(32769)).unwrap();
    assert!(bundle(&root, "example").is_err());
    fs::remove_file(path.join("extension.js")).unwrap();
    assert!(bundle(&root, "example").is_err());
}

fn install_v2(root: &Path) -> PathBuf {
    install(
        root,
        "example",
        serde_json::json!({"version":2,"entry":"extension.js"}),
    )
}

#[test]
fn v2_returns_only_approved_snapshots_with_posix_paths_and_normalized_entry() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let dir = install(
        &root,
        "example",
        serde_json::json!({"version":2,"entry":"./src/main.tsx"}),
    );
    fs::remove_file(dir.join("extension.js")).unwrap();
    for path in ["src/lib", "src/.cache", "node_modules/pkg"] {
        fs::create_dir_all(dir.join(path)).unwrap();
    }
    let files = serde_json::json!({
        "src/main.tsx":"import './lib'; import '../theme.css';",
        "src/lib/index.ts":"export * from './util';",
        "src/lib/util.js":"export const value = 1;",
        "src/unused.jsx":"export const item = <div/>;",
        "theme.css":".item {}"
    });
    for (path, content) in files.as_object().unwrap() {
        fs::write(dir.join(path), content.as_str().unwrap()).unwrap();
    }
    let initial = discover(&root, |_, _| false);
    assert!(initial.errors.is_empty());
    let entry = &initial.entries[0];
    let wire = serde_json::to_value(entry).unwrap();
    assert_eq!(wire["manifest"]["entry"], "src/main.tsx");
    assert!(!entry.trusted);
    assert!(wire.get("source").is_none());
    assert!(wire.get("files").is_none());
    for path in [
        "node_modules/pkg/index.js",
        "src/.cache/stale.ts",
        "src/types.d.ts",
        "notes.md",
    ] {
        fs::write(dir.join(path), [0xff]).unwrap();
    }
    let approved = discover(&root, |slot, hash| {
        assert_eq!(slot, "example");
        // Never reopen a path to populate the payload after checking trust.
        fs::write(dir.join("theme.css"), "changed").unwrap();
        hash == entry.fingerprint
    });
    assert!(approved.errors.is_empty());
    let wire = serde_json::to_value(&approved.entries[0]).unwrap();
    assert_eq!(wire["trusted"], true);
    assert_eq!(wire["files"], files);
    assert!(wire.get("source").is_none());
    assert_ne!(
        bundle(&root, "example").unwrap().unwrap().fingerprint,
        entry.fingerprint
    );
}

#[tokio::test]
async fn v2_approval_and_process_validation_cover_the_entire_tree() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let dir = install_v2(&root);
    let helper = dir.join("unused.ts");
    fs::write(&helper, "export {}").unwrap();
    let mut hash = bundle(&root, "example").unwrap().unwrap().fingerprint;
    let manifest = dir.join("extension.json");
    let text = fs::read_to_string(&manifest).unwrap();
    let settings = root.join("config/settings.json");
    for change in [
        "edit", "rename", "remove", "add", "theme", "entry", "manifest",
    ] {
        assert!(
            current_manifest(&root, settings.clone(), "example", &hash)
                .await
                .unwrap()
                .is_some()
        );
        match change {
            "edit" => fs::write(&helper, "export { }").unwrap(),
            "rename" => fs::rename(&helper, dir.join("other.ts")).unwrap(),
            "remove" => fs::remove_file(dir.join("other.ts")).unwrap(),
            "add" => fs::write(dir.join("style.css"), "").unwrap(),
            "theme" => fs::write(dir.join("unused.theme.json"), "{}").unwrap(),
            "entry" => fs::write(dir.join("extension.js"), "export {}").unwrap(),
            "manifest" => fs::write(&manifest, format!("{text}\n")).unwrap(),
            _ => unreachable!(),
        }
        assert!(
            current_manifest(&root, settings.clone(), "example", &hash)
                .await
                .unwrap()
                .is_none()
        );
        let stale = discover(&root, |_, candidate| candidate == hash);
        assert!(stale.errors.is_empty());
        let entry = &stale.entries[0];
        assert!(!entry.trusted, "{change}");
        assert!(serde_json::to_value(entry).unwrap().get("files").is_none());
        hash.clone_from(&entry.fingerprint);
    }
}

#[test]
fn declarative_and_mixed_packages_disclose_normalized_approved_files() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let dir = install(
        &root,
        "example",
        serde_json::json!({"version":2,"contributes":{
            "styles":["./ui/style.css"],"themes":["./dark.theme.json"]
        }}),
    );
    fs::remove_file(dir.join("extension.js")).unwrap();
    fs::create_dir(dir.join("ui")).unwrap();
    fs::write(dir.join("ui/style.css"), "body {}").unwrap();
    fs::write(dir.join("dark.theme.json"), "{}").unwrap();
    let initial = discover(&root, |_, _| false);
    assert!(initial.errors.is_empty());
    let item = &initial.entries[0];
    let wire = serde_json::to_value(item).unwrap();
    assert!(wire.get("files").is_none());
    assert!(wire["manifest"].get("entry").is_none());
    assert_eq!(wire["manifest"]["contributes"]["styles"][0], "ui/style.css");
    assert_eq!(
        wire["manifest"]["contributes"]["themes"][0],
        "dark.theme.json"
    );
    let approved = discover(&root, |_, hash| hash == item.fingerprint);
    let wire = serde_json::to_value(&approved.entries[0]).unwrap();
    assert_eq!(wire["files"]["ui/style.css"], "body {}");
    assert_eq!(wire["files"]["dark.theme.json"], "{}");
    fs::write(dir.join("dark.theme.json"), "{ }").unwrap();
    assert!(!discover(&root, |_, hash| hash == item.fingerprint).entries[0].trusted);

    let contributions = serde_json::json!({
        "cards":true,"layout":true,"projectBar":true,
        "styles":["ui/style.css"],"themes":["dark.theme.json"]
    });
    install(
        &root,
        "example",
        serde_json::json!({"version":2,"entry":"extension.js","contributes":contributions}),
    );
    let mixed = discover(&root, |_, _| true);
    let wire = serde_json::to_value(&mixed.entries[0]).unwrap();
    assert_eq!(wire["manifest"]["contributes"], contributions);
    assert!(wire["files"].get("extension.js").is_some());
    fs::write(dir.join("dark.theme.json"), "{").unwrap();
    assert!(bundle(&root, "example").is_err());
}

#[test]
fn contributions_require_valid_v2_assets_and_behavior_requires_an_entry() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let dir = install_v2(&root);
    fs::write(dir.join("style.css"), "").unwrap();
    fs::write(dir.join("dark.theme.json"), "{}").unwrap();
    for contributes in [
        serde_json::json!({"styles":["style.css"]}),
        serde_json::json!({"themes":["dark.theme.json"]}),
    ] {
        install(
            &root,
            "example",
            serde_json::json!({"contributes":contributes}),
        );
        assert!(bundle(&root, "example").is_err());
        let fields = serde_json::json!({"version":2,"contributes":contributes});
        install(&root, "example", fields.clone());
        assert!(bundle(&root, "example").unwrap().is_some());
        for extra in [
            serde_json::json!({"actions":[{"id":"a","label":"A","detail":"A"}]}),
            serde_json::json!({"events":["opened"]}),
            serde_json::json!({"sidebar":{"label":"View"}}),
            serde_json::json!({"refreshSeconds":15}),
            serde_json::json!({"refreshOnSettlement":true}),
            serde_json::json!({"observe":"linked"}),
            serde_json::json!({"settings":[{"id":"s","label":"S","description":"S"}]}),
            serde_json::json!({"processes":{"run":{"executable":"run","pathSetting":"s"}}}),
        ] {
            let mut manifest = fields.clone();
            manifest
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            install(&root, "example", manifest);
            assert!(bundle(&root, "example").is_err(), "{extra}");
        }
        for flag in ["cards", "layout", "projectBar"] {
            let mut manifest = fields.clone();
            manifest["contributes"][flag] = true.into();
            install(&root, "example", manifest);
            assert!(bundle(&root, "example").is_err(), "{flag}");
        }
    }
    for contributes in [
        serde_json::json!(null),
        serde_json::json!({"unknown":true}),
        serde_json::json!({"cards":false}),
        serde_json::json!({"projectBar":null}),
        serde_json::json!({"layout":"true"}),
        serde_json::json!({"styles":["missing.css"]}),
        serde_json::json!({"styles":["dark.theme.json"]}),
        serde_json::json!({"styles":["././style.css"]}),
        serde_json::json!({"themes":["style.css"]}),
        serde_json::json!({"themes":["../dark.theme.json"]}),
        serde_json::json!({"themes":["missing.theme.json"]}),
    ] {
        install(
            &root,
            "example",
            serde_json::json!({"version":2,"entry":"extension.js","contributes":contributes}),
        );
        assert!(bundle(&root, "example").is_err(), "{contributes}");
    }
}

#[tokio::test]
async fn global_slots_are_project_bound_and_collisions_block_both_scopes() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let root = base.join("project");
    let settings = base.join("config/settings.json");
    let global = base.join("config/extensions");
    install(&base, "parent", serde_json::json!({}));
    install(&root, "z", serde_json::json!({}));
    let fields = serde_json::json!({"version":2,"entry":"extension.js"});
    let dir = install_at(&global, "a", fields.clone());
    let initial = super::discover(&root, &settings, |slot, _| slot == "global:a");
    assert!(initial.errors.is_empty());
    assert_eq!(initial.entries.len(), 2);
    assert_eq!(initial.entries[0].slot, "z");
    assert!(!initial.entries[0].trusted);
    let item = &initial.entries[1];
    let wire = serde_json::to_value(item).unwrap();
    assert_eq!(wire["scope"], "global");
    assert_eq!(wire["slot"], "global:a");
    assert_eq!(wire["manifest"]["id"], "a");
    assert!(wire["files"].get("extension.js").is_some());
    for key in [trust_key, settings_key] {
        assert_ne!(key(&root, "global:a"), key(&root, "a"));
        assert_ne!(key(&root, "global:a"), key(&base, "global:a"));
    }
    let hash = &item.fingerprint;
    assert!(
        current_manifest(&root, settings.clone(), "global:a", hash)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        current_manifest(&root, settings.clone(), "a", hash)
            .await
            .unwrap()
            .is_none()
    );
    install(&root, "a", fields);
    let conflict = super::discover(&root, &settings, |_, _| true);
    assert_eq!(conflict.entries.len(), 1);
    assert_eq!(conflict.entries[0].slot, "z");
    assert_eq!(conflict.errors.len(), 1);
    assert!(conflict.errors[0].contains("Duplicate extension ID 'a'"));
    for slot in ["a", "global:a"] {
        assert!(
            current_manifest(&root, settings.clone(), slot, hash)
                .await
                .unwrap()
                .is_none()
        );
    }
    fs::remove_dir_all(dir).unwrap();
    assert!(
        current_manifest(&root, settings.clone(), "global:a", hash)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        current_manifest(&root, settings, "a", hash)
            .await
            .unwrap()
            .is_some()
    );
}

#[test]
fn limits_are_independent_and_sorted_per_scope() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    for n in (0..9).rev() {
        install(&root, &format!("p{n}"), serde_json::json!({}));
        install_at(
            &root.join("config/extensions"),
            &format!("g{n}"),
            serde_json::json!({}),
        );
    }
    let catalog = discover(&root, |_, _| true);
    assert_eq!(catalog.errors.len(), 2);
    assert_eq!(catalog.entries.len(), 16);
    for i in 0..8 {
        assert_eq!(catalog.entries[i].slot, format!("p{i}"));
        assert_eq!(catalog.entries[i + 8].slot, format!("global:g{i}"));
    }
}

#[test]
fn v2_fingerprint_frames_manifest_paths_and_content() {
    let files = modules::Files::from([("z.js".into(), "z".into()), ("a.ts".into(), "é".into())]);
    let mut expected = Sha256::new();
    expected.update(b"\0nimrod.project-extension.v2\0");
    for value in ["{}", "a.ts", "é", "z.js", "z"] {
        expected.update((value.len() as u64).to_be_bytes());
        expected.update(value);
    }
    assert_eq!(
        modules::fingerprint("{}", &files),
        format!("{:x}", expected.finalize())
    );
}

#[test]
fn v2_validates_entry_and_shared_manifest_fields_without_affecting_siblings() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    install(&root, "legacy", serde_json::json!({}));
    let dir = install_v2(&root);
    for name in [
        "extension.ts",
        "extension.jsx",
        "extension.tsx",
        "style.css",
    ] {
        fs::write(dir.join(name), "module").unwrap();
    }
    for name in [
        "extension.js",
        "extension.ts",
        "extension.jsx",
        "extension.tsx",
    ] {
        install(
            &root,
            "example",
            serde_json::json!({"version":2,"entry":name}),
        );
        assert!(bundle(&root, "example").unwrap().is_some());
    }
    for fields in [
        serde_json::json!({"version":2}),
        serde_json::json!({"version":2,"entry":null}),
        serde_json::json!({"version":2,"entry":true}),
        serde_json::json!({"version":2,"entry":"extension.js","refreshSeconds":1}),
        serde_json::json!({"version":2,"entry":"extension.js","unknown":true}),
    ] {
        install(&root, "example", fields);
        assert!(bundle(&root, "example").is_err());
    }
    for entry in [
        "",
        "missing.ts",
        "style.css",
        "types.d.ts",
        "/extension.js",
        "../extension.js",
        "././extension.js",
        "sub/../extension.js",
        "sub//extension.js",
        "sub/./extension.js",
        "sub\\extension.js",
        "C:/extension.js",
        "https://example.org/extension.js",
        "extension.js?raw",
        "extension.js#hash",
        "%2e%2e/extension.js",
        ".cache/extra.ts",
        "node_modules/pkg/main.js",
    ] {
        install(
            &root,
            "example",
            serde_json::json!({"version":2,"entry":entry}),
        );
        let catalog = discover(&root, |_, _| true);
        assert_eq!(catalog.errors.len(), 1, "{entry}");
        assert_eq!(catalog.entries.len(), 1);
        assert_eq!(catalog.entries[0].slot, "legacy");
    }
}

#[test]
fn v2_bounds_contents_file_count_and_walk() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let dir = install_v2(&root);
    let entry = dir.join("extension.js");
    let read = || bundle(&root, "example");
    let prefix = format!("{}/", "a".repeat(124)).repeat(4);
    let long_path = format!("{prefix}extension.js");
    assert_eq!(long_path.len(), 512);
    assert!(modules::normalize_entry(&long_path).is_ok());
    assert!(modules::normalize_entry(&format!("x{long_path}")).is_err());
    for bytes in [vec![0], vec![0xff], vec![b'a'; 256 * 1024 + 1]] {
        fs::write(&entry, bytes).unwrap();
        assert!(read().is_err());
    }
    let full = vec![b'a'; 256 * 1024];
    fs::write(&entry, &full).unwrap();
    for i in 0..3 {
        fs::write(dir.join(format!("{i}.css")), &full).unwrap();
    }
    assert!(read().unwrap().is_some());
    fs::write(dir.join("extra.ts"), "x").unwrap();
    assert!(read().is_err());
    fs::write(dir.join("extra.ts"), "").unwrap();
    for i in 5..128 {
        fs::write(dir.join(format!("{i}.ts")), "").unwrap();
    }
    assert!(read().unwrap().is_some());
    fs::write(dir.join("overflow.ts"), "").unwrap();
    assert!(read().is_err());
    fs::remove_file(dir.join("overflow.ts")).unwrap();
    let deep = dir.join("d/".repeat(12));
    fs::create_dir_all(&deep).unwrap();
    assert!(read().unwrap().is_some());
    fs::create_dir(deep.join("extra")).unwrap();
    assert!(read().is_err());
    fs::remove_dir_all(dir.join("d")).unwrap();
    // Even non-module directory entries consume traversal budget.
    for i in 129..2048 {
        fs::write(dir.join(format!("{i}.txt")), "").unwrap();
    }
    assert!(read().unwrap().is_some());
    fs::write(dir.join("extra.txt"), "").unwrap();
    assert!(read().is_err());
}

#[cfg(unix)]
#[test]
fn v2_rejects_ambiguous_names_and_symlinks_including_local_targets() {
    use std::os::unix::fs::symlink;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let dir = install_v2(&root);
    for name in ["a\\b.js", "x?y.ts", "x#y.css", "a%2fb.tsx"] {
        let file = dir.join(name);
        fs::write(&file, "module").unwrap();
        assert!(bundle(&root, "example").is_err());
        fs::remove_file(file).unwrap();
    }
    let alias = dir.join("EXTENSION.js");
    if !alias.exists() {
        fs::write(&alias, "module").unwrap();
        assert!(bundle(&root, "example").is_err());
        fs::remove_file(alias).unwrap();
    }
    for target in [dir.join("extension.js"), root.clone(), dir.join("missing")] {
        let link = dir.join("alias.js");
        symlink(target, &link).unwrap();
        assert!(bundle(&root, "example").is_err());
        fs::remove_file(link).unwrap();
    }
    let manifest = dir.join("extension.json");
    fs::rename(&manifest, dir.join("real.json")).unwrap();
    symlink("real.json", &manifest).unwrap();
    assert!(bundle(&root, "example").is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn subprocess_preserves_argument_boundaries_and_limits_output() {
    let temp = tempfile::tempdir().unwrap();
    let printf = which::which("printf").unwrap();
    let args = vec!["%s".to_string(), "a b".to_string()];
    let output = run_process(printf.clone(), temp.path(), args.clone(), 3)
        .await
        .unwrap();
    assert_eq!(output["stdout"], "a b");
    assert_eq!(output["code"], 0);
    assert!(run_process(printf, temp.path(), args, 2).await.is_err());
}
