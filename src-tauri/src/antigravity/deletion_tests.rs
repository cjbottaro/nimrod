use super::*;
use serde_json::json;

const ID: &str = "01234567-89ab-4cde-8123-456789abcdef";
const OTHER: &str = "abcdef01-2345-4678-9012-abcdef012345";
const PROJECT: &str = "/fixture/project";
const PREVIEW: &str = "Matched 1 conversation(s) to delete (416.0 KB on disk):\n  ID  SIZE  MODIFIED  ROLE  TITLE\n  01234567-89ab-4cde-8123-456789abcdef  416.0 KB  2026-12-04  main  (untitled)\n\nDry run only; no changes made.\n";

fn prepare(state: &AntigravityDeletion, window: &str, listed: bool) -> Result<Ticket, String> {
    state.prepare(
        window,
        PROJECT.into(),
        exact_id(ID).unwrap(),
        "/fixture/agy".into(),
        listed,
    )
}

#[test]
fn cli_requires_full_uuid_and_a_single_unambiguous_preview() {
    for invalid in [
        "",
        "--yes",
        "../foo",
        "01234567",
        &ID.to_uppercase(),
        &format!("{ID} {OTHER}"),
    ] {
        assert!(exact_id(invalid).is_none());
    }
    assert!(exact_preview(PREVIEW, ID));
    for invalid in [
        PREVIEW.replace(ID, OTHER),
        PREVIEW.replace("Matched 1", "Matched 2"),
        PREVIEW.replace("Dry run", &format!("{OTHER}\nDry run")),
        PREVIEW.replace("Dry run only;", "Maybe;"),
    ] {
        assert!(!exact_preview(&invalid, ID));
    }
}

// Exercise the real child arguments and postcondition against an isolated stub,
// not a developer's installed CLI or saved conversation store.
#[cfg(unix)]
#[tokio::test]
async fn removal_requires_both_success_and_exact_not_found_without_retry() {
    use std::{fs, os::unix::fs::PermissionsExt};
    for (mode, confirmed) in [
        ("gone", true),
        ("still-present", false),
        ("failed", false),
        ("uncertain", false),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("agy-fixture");
        fs::write(tmp.path().join("mode"), mode).unwrap();
        fs::write(tmp.path().join("preview"), PREVIEW).unwrap();
        fs::write(&exe, r#"#!/bin/sh
set -eu
[ "$#" = 5 ] && [ "$1 $2 $4 $5" = "conversations clean -- 01234567-89ab-4cde-8123-456789abcdef" ] || exit 99
printf '%s\n' "$3" >> calls
case "$3" in
  --yes) touch called; [ "$(cat mode)" != failed ] ;;
  --dry-run)
    if [ ! -f called ] || [ "$(cat mode)" = still-present ]; then cat preview; exit 0; fi
    if [ "$(cat mode)" = gone ]; then printf 'Error: conversation "%s" not found\n' "$5" >&2; fi
    exit 1 ;;
  *) exit 99 ;;
esac
"#).unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o700)).unwrap();
        let target = Ticket {
            key: Uuid::new_v4(),
            id: exact_id(ID).unwrap(),
            issued: Instant::now(),
            cwd: tmp.path().into(),
            exe,
            requires_catalog: true,
        };
        preview(&target).await.unwrap();
        assert_eq!(remove_one(&target).await.is_ok(), confirmed);
        let calls = fs::read_to_string(tmp.path().join("calls")).unwrap();
        let expected = if mode == "failed" {
            "--dry-run\n--yes\n"
        } else {
            "--dry-run\n--yes\n--dry-run\n"
        };
        assert_eq!(calls, expected);
    }
}

fn reply(request: u64, result: Value) -> Value {
    json!({"jsonrpc":"2.0","id":request,"result":result})
}

#[test]
fn catalog_proof_is_native_correlated_exact_and_window_scoped() {
    let state = AntigravityDeletion::default();
    let peer = state.observe("one", Path::new(PROJECT));
    let page = |cwd: &str| reply(1, json!({"sessions":[{"sessionId": ID, "cwd":cwd}]}));
    peer.received(&page(PROJECT));
    assert!(prepare(&state, "one", true).is_err());
    let list = json!({"id":1,"method":"session/list","params":{"cwd":PROJECT}});
    peer.before_write(&list).unwrap();
    peer.received(&page("/another"));
    assert!(prepare(&state, "one", true).is_err());
    peer.before_write(&list).unwrap();
    peer.received(&page(PROJECT));
    assert!(prepare(&state, "other-window", true).is_err());
    assert!(prepare(&state, "one", false).is_err());
    let ticket = prepare(&state, "one", true).unwrap();
    assert!(ticket.requires_catalog);
    assert!(
        state
            .reviewed("other-window", Path::new(PROJECT), &ticket.key.to_string())
            .is_err()
    );
    peer.before_write(&list).unwrap();
    peer.received(&reply(1, json!({"sessions":[]})));
    assert!(state.claim("one", &ticket).is_err());
}

#[test]
fn created_identity_survives_review_but_never_skips_owned_stop_or_allows_replay() {
    let state = AntigravityDeletion::default();
    let cwd = Path::new(PROJECT);
    let writer = state.observe("one", cwd);
    writer
        .before_write(&json!({"id":1,"method":"session/new"}))
        .unwrap();
    writer.received(&reply(1, json!({"sessionId":ID})));
    let ticket = prepare(&state, "one", false).unwrap();
    assert!(!ticket.requires_catalog);
    assert!(state.claim("one", &ticket).is_err());
    let ticket = prepare(&state, "one", false).unwrap();
    drop(writer);
    let other = state.observe("two", cwd);
    let load = json!({"id":1,"method":"session/load","params":{"sessionId":ID}});
    let fence = state.claim("one", &ticket).unwrap();
    assert!(other.before_write(&load).is_err());
    assert!(state.claim("one", &ticket).is_err());
    drop(fence);
    other.before_write(&load).unwrap();
    assert!(
        prepare(&state, "two", false).is_err(),
        "a client-supplied load ID is not project evidence"
    );
}
