use super::{antigravity_executable, cli};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct Report {
    status: String,
    command: UsageCommand,
}

#[derive(Deserialize)]
struct UsageCommand {
    name: String,
    data: UsageData,
}

#[derive(Deserialize)]
struct UsageData {
    groups: Vec<Group>,
}

#[derive(Deserialize)]
struct Group {
    name: String,
    buckets: Vec<Bucket>,
}

#[derive(Deserialize)]
struct Bucket {
    window: String,
    remaining_fraction: Option<f64>,
    reset_time: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageWindow {
    group: String,
    window: String,
    remaining: f64,
    reset: Option<String>,
}

fn windows(output: &str) -> Result<Vec<UsageWindow>, &'static str> {
    let report: Report =
        serde_json::from_str(output).map_err(|_| "Unrecognized Antigravity quota response")?;
    if report.status != "SUCCESS" || report.command.name != "usage" {
        return Err("Antigravity did not return quota data");
    }
    let mut windows = Vec::new();
    for group in report.command.data.groups {
        if group.name.trim().is_empty()
            || group.name.len() > 128
            || group.name.chars().any(char::is_control)
        {
            continue;
        }
        for bucket in group.buckets {
            if !matches!(bucket.window.as_str(), "5h" | "weekly") {
                continue;
            }
            if let Some(remaining) = bucket
                .remaining_fraction
                .filter(|value| (0.0..=1.0).contains(value))
            {
                windows.push(UsageWindow {
                    group: group.name.clone(),
                    window: bucket.window,
                    remaining,
                    reset: bucket.reset_time.filter(|value| value.len() <= 64),
                });
            }
        }
    }
    Ok(windows)
}

#[tauri::command]
pub(crate) async fn antigravity_usage(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
) -> Result<Vec<UsageWindow>, String> {
    let cwd = cli::project(&app, &window)?;
    let exe = antigravity_executable(&app).ok_or("Antigravity CLI not found")?;
    let report = cli::run(&exe, Some(&cwd), &["usage", "--json"], &[])
        .await
        .map_err(|_| "Antigravity quota request failed")?;
    if !report.status.success() {
        return Err("Antigravity quota request failed".into());
    }
    windows(&report.stdout).map_err(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_structured_usage_and_preserves_zero() {
        let rows = windows(
            r#"{"status":"SUCCESS","response":"not parsed","command":{"name":"usage","data":{"groups":[{"name":"Example","buckets":[{"window":"weekly","remaining_fraction":0},{"window":"5h"},{"window":"future","remaining_fraction":0.5}]}]}}}"#,
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].window, "weekly");
        assert_eq!(rows[0].remaining, 0.0);
        assert!(rows[0].reset.is_none());
        assert!(windows(r#"{"status":"SUCCESS","response":"5h 50%"}"#).is_err());
    }
}
