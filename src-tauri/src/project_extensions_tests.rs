use super::*;
use std::fs;

fn install(root: &Path, id: &str, fields: Value) -> PathBuf {
    let dir = root.join(".nimrod/extensions").join(id);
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
    assert!(initial.entries.iter().all(|item| item.source.is_none()));
    assert_eq!(initial.entries[0].slot, "a");
    let approved = |slot: &str, hash: &str| slot == "b" && initial.entries[1].fingerprint == hash;
    assert!(discover(&root, approved).entries[1].source.is_some());
    fs::write(b.join("extension.js"), "changed").unwrap();
    assert!(!discover(&root, approved).entries[1].trusted);
    install(&root, "b", serde_json::json!({"name":"renamed"}));
    assert!(!discover(&root, approved).entries[1].trusted);
    assert_ne!(trust_key(&root, "a"), trust_key(&root, "b"));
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
