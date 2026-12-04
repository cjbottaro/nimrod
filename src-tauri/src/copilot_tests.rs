use super::*;
#[test]
fn startup_discovery_uses_configured_paths_without_launching_a_harness() {
    let binary = std::env::current_exe().unwrap();
    let missing = binary
        .parent()
        .unwrap()
        .join(format!("missing-{}", uuid::Uuid::new_v4()));
    assert_eq!(
        copilot_runtime_available(Some(binary.clone()), Some(binary.clone())),
        cfg!(unix)
    );
    assert!(!copilot_runtime_available(
        Some(missing.clone()),
        Some(binary.clone())
    ));
    assert_eq!(resolve_cli(Some(binary.clone())).unwrap(), binary);
    assert!(
        resolve_cli(Some(missing)).is_err(),
        "a missing override must not fall back to an installed CLI"
    );
    assert!(!copilot_runtime_available(
        Some(binary.clone()),
        Some(binary.with_file_name("missing-node"))
    ));
}

use serde_json::json;

#[test]
fn diagnostics_flag_is_optional_and_boolean_without_adding_a_harness_operation() {
    for enabled in [true, false] {
        assert!(
            validate_message(&json!({"id":"one","method":"initialize","diagnostics":enabled}))
                .is_ok()
        );
    }
    for invalid in [json!(null), json!("true"), json!(1), json!({})] {
        assert!(
            validate_message(&json!({"id":"one","method":"initialize","diagnostics":invalid}))
                .is_err()
        );
    }
    assert!(validate_message(&json!({"id":"one","method":"diagnostics"})).is_err());
}

#[test]
fn folder_trust_requires_an_explicit_boolean_choice() {
    for trust in [true, false] {
        assert!(
            validate_message(&json!({"id":"trust","method":"folder-trust","trust":trust})).is_ok()
        );
    }
    for trust in [json!(null), json!("user"), json!(1), json!({})] {
        assert!(
            validate_message(&json!({"id":"trust","method":"folder-trust","trust":trust})).is_err()
        );
    }
    assert!(validate_message(&json!({"id":"trust","method":"folder-trust"})).is_err());
}

#[test]
fn rename_validates_the_sdk_name_limits() {
    assert!(
        validate_message(&json!({"id":"one","method":"rename","name":"Friendly name"})).is_ok()
    );
    for name in [
        "".to_string(),
        " ".into(),
        "two\nlines".into(),
        "x".repeat(101),
    ] {
        assert!(validate_message(&json!({"id":"one","method":"rename","name":name})).is_err());
    }
}

#[test]
fn retention_records_require_an_exact_saved_session_id_at_the_native_boundary() {
    assert!(
        validate_message(&json!({"id":"retention","method":"retention","sessionId":"exact-id"}))
            .is_ok()
    );
    for payload in [
        json!({}),
        json!({"sessionId":null}),
        json!({"sessionId":""}),
        json!({"sessionId":"  "}),
        json!({"sessionId":true}),
        json!({"sessionId":42}),
        json!({"sessionId":[]}),
        json!({"sessionId":{}}),
    ] {
        let mut message = payload;
        message["id"] = json!("retention");
        message["method"] = json!("retention");
        assert!(validate_message(&message).is_err(), "{message}");
    }
}

#[test]
fn bridge_records_are_not_acp_or_pi_packets() {
    assert!(validate_message(&json!({"id":"one","method":"prompt","text":"fixture"})).is_ok());
    assert!(validate_message(&json!({"id":"one","method":"connect","sessionId":"exact"})).is_ok());
    assert!(validate_message(&json!({"id":"one","method":"commands"})).is_ok());
    assert!(validate_message(&json!({"id":"one","method":"command-skills"})).is_ok());
    assert!(validate_message(&json!({"id":"one","method":"mcp-configured"})).is_ok());
    for enabled in [true, false] {
        let request = json!({"id":"one","method":"mcp-configured","diagnostics":enabled});
        assert!(validate_message(&request).is_ok());
        let mut invalid = request;
        invalid["sessionId"] = json!("other");
        assert!(validate_message(&invalid).is_err());
    }
    assert!(
        validate_message(&json!({"id":"one","method":"mcp-configured","diagnostics":"false"}))
            .is_err()
    );
    for method in ["mcp-connect", "mcp-reconnect"] {
        let request =
            json!({"id":"one","method":method,"serverName":"fixture","diagnostics":false});
        assert!(validate_message(&request).is_ok());
        for (key, value) in [
            ("config", json!({})),
            ("sessionId", json!("other")),
            ("serverName", json!("\nfixture")),
        ] {
            let mut invalid = request.clone();
            invalid[key] = value;
            assert!(validate_message(&invalid).is_err());
        }
    }
    assert!(validate_message(&json!({"id":"one","method":"usage"})).is_ok());
    assert!(validate_message(&json!({"id":"one","method":"context"})).is_ok());
    assert!(
        validate_message(
            &json!({"id":"one","method":"command","name":"permissions","input":"show"})
        )
        .is_ok()
    );
    assert!(
        validate_message(&json!({"id":"one","method":"command","name":"/permissions"})).is_err()
    );
    assert!(
        validate_message(&json!({"id":"one","method":"command","name":"permissions show"}))
            .is_err()
    );
    assert!(
        validate_message(&json!({"id":"one","method":"command","name":"permissions","input":true}))
            .is_err()
    );
    assert!(validate_message(&json!({"id":"one","method":"session/prompt"})).is_err());
    assert!(validate_message(&json!({"type":"prompt","message":"fixture"})).is_err());
    assert!(validate_message(&json!({"id":"one","method":"connect","sessionId":"  "})).is_err());
    assert!(
        validate_message(
            &json!({"id":"one","method":"decision","decisionId":"choice","value":true})
        )
        .is_err()
    );
}

#[test]
fn image_prompts_accept_inline_bytes_and_reject_invalid_or_oversized_inputs() {
    let image = json!({"type":"image","mimeType":"image/png","data":"YWJj"});
    for text in ["", "Image caption"] {
        assert!(
            validate_message(
                &json!({"id":"image","method":"prompt","text":text,"images":[image.clone()]})
            )
            .is_ok()
        );
    }
    for images in [
        json!(null),
        json!({}),
        json!(vec![image.clone(); 9]),
        json!([{"type":"image","mimeType":"image/svg+xml","data":"YWJj"}]),
        json!([{"type":"image","mimeType":"image/png","data":"javascript:evil"}]),
        json!([{"type":"image","mimeType":"image/png","data":"===="}]),
        json!([{"type":"image","mimeType":"image/png","data":"AAAA".repeat(1_400_000)}]),
        json!(vec![
            json!({"type":"image","mimeType":"image/png","data":"AAAA".repeat(1_000_000)});
            3
        ]),
    ] {
        assert!(
            validate_message(
                &json!({"id":"image","method":"prompt","text":"caption","images":images})
            )
            .is_err()
        );
    }
    assert!(
        validate_message(
            &json!({"id":"image","method":"prompt","text":"/command","images":[image]})
        )
        .is_err()
    );
    assert!(
        validate_message(&json!({"id":"image","method":"prompt","text":"","images":[]})).is_err()
    );
}

#[test]
fn configuration_records_accept_current_setting_value_contract() {
    for (setting, value) in [
        ("model", "large"),
        ("effort", "high"),
        ("mode", "plan"),
        ("context-tier", "long_context"),
    ] {
        let message = json!({
            "id": "configuration",
            "method": "configure",
            "setting": setting,
            "value": value,
        });
        assert!(validate_message(&message).is_ok(), "{message}");
    }
}

#[test]
fn configuration_records_reject_legacy_and_malformed_payloads() {
    for payload in [
        json!({"model":"large"}),
        json!({"setting":"model","model":"large"}),
        json!({"value":"large"}),
        json!({"setting":"model"}),
        json!({"setting":null,"value":"large"}),
        json!({"setting":true,"value":"large"}),
        json!({"setting":"unsupported","value":"large"}),
        json!({"setting":"model","value":null}),
        json!({"setting":"effort","value":true}),
        json!({"setting":"mode","value":1}),
        json!({"setting":"context-tier","value":{}}),
    ] {
        let mut message = payload;
        message["id"] = json!("configuration");
        message["method"] = json!("configure");
        assert!(validate_message(&message).is_err(), "{message}");
    }
}

#[tokio::test]
async fn reload_generations_rotate_without_affecting_other_windows() {
    let host = CopilotHost::default();
    let a = host.reset_window("a").await.unwrap();
    let b = host.reset_window("b").await.unwrap();
    let newer = host.reset_window("a").await.unwrap();
    assert_ne!(a, newer);
    let state = host.windows.lock().await;
    assert_eq!(state.generations.get("a"), Some(&newer));
    assert_eq!(state.generations.get("b"), Some(&b));
}

#[tokio::test]
async fn stopping_before_spawn_retires_only_that_window_token() {
    let host = CopilotHost::default();
    host.stop_window("a", Some("late"), false).await.unwrap();
    {
        let state = host.windows.lock().await;
        assert!(state.retired.contains(&("a".into(), "late".into())));
        assert!(!state.retired.contains(&("b".into(), "late".into())));
    }
    host.reset_window("a").await.unwrap();
    assert!(host.windows.lock().await.retired.is_empty());
}

#[cfg(unix)]
#[tokio::test]
async fn owned_offline_sdk_bridge_drains_and_exits_without_a_real_cli() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf();
    let mut child = Command::new(crate::find_program("node").expect("fixture Node"))
        .args([
            "--import",
            "./test/fixtures/copilot-sdk-register.mjs",
            "copilot/bridge.mjs",
            "/fixture/copilot",
            "/fixture/project",
        ])
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .process_group(0)
        .spawn()
        .unwrap();
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let (writer, writes) = mpsc::channel(4);
    let (stop, stopped) = oneshot::channel();
    let (output, mut packets) = mpsc::unbounded_channel();
    let task = tokio::spawn(supervise(
        child,
        stdin,
        stdout,
        stderr,
        writes,
        stopped,
        Output::new(move |packet| output.send(packet).map_err(|error| error.to_string())),
    ));
    for (message, expected) in [
        (json!({"id":"init","method":"initialize"}), None),
        (
            json!({"id":"saved","method":"retention","sessionId":"fixture-sdk"}),
            Some(json!("saved")),
        ),
        (
            json!({"id":"absent","method":"retention","sessionId":"missing"}),
            Some(json!("absent")),
        ),
        (
            json!({"id":"hidden","method":"retention","sessionId":"unlisted"}),
            Some(json!("saved")),
        ),
        (json!({"id":"connect","method":"connect"}), None),
    ] {
        // Use the same validation gate as write_copilot, not just direct bridge stdin.
        assert!(validate_message(&message).is_ok(), "{message}");
        let id = message["id"].clone();
        let (reply, delivered) = oneshot::channel();
        writer.send((message, reply)).await.unwrap();
        assert!(delivered.await.unwrap().is_ok());
        timeout(Duration::from_secs(5), async {
            loop {
                if let Some(Packet::Rpc { value }) = packets.recv().await {
                    if value["kind"] == "result" && value["id"] == id {
                        assert!(value.get("error").is_none(), "{value}");
                        if let Some(expected) = &expected {
                            assert_eq!(&value["result"], expected, "{value}");
                        }
                        break;
                    }
                } else {
                    panic!("offline SDK fixture disconnected before reply");
                }
            }
        })
        .await
        .unwrap();
    }
    stop.send(()).unwrap();
    let result = timeout(Duration::from_secs(12), task)
        .await
        .unwrap()
        .unwrap();
    if let Err(failed) = result {
        panic!("owned offline bridge did not stop: {}", failed.error);
    }
}
