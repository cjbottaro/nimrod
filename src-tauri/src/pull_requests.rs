use serde::Serialize;
use serde_json::Value;
use std::{io::ErrorKind, process::Stdio, time::Duration};

fn repository_parts(path: &str) -> Option<(&str, &str)> {
    let (owner, repo) = path.split_once('/')?;
    if !(1..=39).contains(&owner.len())
        || !(1..=100).contains(&repo.len())
        || matches!(repo, "." | "..")
        || !owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        || !repo
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
    {
        return None;
    }
    Some((owner, repo))
}

pub(crate) fn valid_repository(url: &str) -> bool {
    let url = url.trim();
    url.get(..19)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://github.com/"))
        && repository_parts(url[19..].strip_suffix('/').unwrap_or(&url[19..])).is_some()
}

fn pull_parts(url: &str) -> Option<(&str, &str, i32)> {
    let (repo, number) = url
        .strip_prefix("https://github.com/")?
        .split_once("/pull/")?;
    let (owner, repo) = repository_parts(repo)?;
    let number = number.parse::<i32>().ok().filter(|n| *n > 0)?;
    Some((owner, repo, number))
}

const FIELDS: &str = "state isDraft headRefOid viewerDidAuthor reviewDecision
    viewerLatestReview { state submittedAt commit { oid } }
    reviewRequests(first: 50) { nodes { requestedReviewer { ... on User { login } } } }
    reviewThreads(first: 50) { nodes { isResolved comments(first: 1) { nodes { viewerDidAuthor } } } }";

#[derive(Serialize)]
struct Status {
    lifecycle: &'static str,
    state: &'static str,
    label: &'static str,
}

#[derive(Serialize)]
pub(crate) struct StatusResult {
    status: Option<Status>,
    error: Option<&'static str>,
}

fn classify(pr: &Value, login: &str) -> Option<Status> {
    let latest = &pr["viewerLatestReview"];
    let requested = pr["reviewRequests"]["nodes"]
        .as_array()
        .is_some_and(|nodes| {
            nodes.iter().any(|node| {
                node["requestedReviewer"]["login"]
                    .as_str()
                    .is_some_and(|name| name.eq_ignore_ascii_case(login))
            })
        });
    let feedback = pr["reviewThreads"]["nodes"]
        .as_array()
        .is_some_and(|nodes| {
            nodes.iter().any(|thread| {
                thread["isResolved"].as_bool() == Some(false)
                    && thread["comments"]["nodes"][0]["viewerDidAuthor"].as_bool() == Some(false)
            })
        });
    let (state, label) = match pr["state"].as_str()? {
        "MERGED" => ("merged", "Merged"),
        "CLOSED" => ("closed", "Closed"),
        "OPEN" if pr["viewerDidAuthor"].as_bool()? => {
            if pr["reviewDecision"] == "CHANGES_REQUESTED" {
                ("feedback", "Changes requested")
            } else if feedback {
                ("feedback", "Unresolved review threads")
            } else if pr["isDraft"] == true {
                ("draft", "Draft")
            } else if pr["reviewDecision"] == "APPROVED" {
                ("open", "Approved")
            } else {
                ("open", "Open")
            }
        }
        "OPEN" if pr["isDraft"] == true => ("draft", "Draft"),
        "OPEN" if requested => ("review", "Review requested from you"),
        "OPEN"
            if !latest["submittedAt"].is_null()
                && latest["state"] != "DISMISSED"
                && latest["commit"]["oid"]
                    .as_str()
                    .zip(pr["headRefOid"].as_str())
                    .is_some_and(|(review, head)| review != head) =>
        {
            (
                "changed",
                "PR head changed since your last submitted review",
            )
        }
        "OPEN" => ("open", "Open"),
        _ => return None,
    };
    let lifecycle = match state {
        "merged" | "closed" => state,
        _ if pr["isDraft"] == true => "draft",
        _ => "open",
    };
    Some(Status { lifecycle, state, label })
}

#[tauri::command]
pub(crate) async fn pull_request_statuses(
    window: tauri::Window,
    urls: Vec<String>,
) -> Result<Vec<StatusResult>, String> {
    if !(window.label() == "main" || window.label().starts_with("workspace-"))
        || urls.is_empty()
        || urls.len() > 20
    {
        return Err("Invalid pull request status request".into());
    }
    let mut query = String::from("query { viewer { login }");
    for (i, url) in urls.iter().enumerate() {
        let (owner, repo, number) = pull_parts(url).ok_or("Invalid GitHub.com pull request URL")?;
        query.push_str(&format!(" p{i}:repository(owner:\"{owner}\",name:\"{repo}\"){{pullRequest(number:{number}){{{FIELDS}}}}}"));
    }
    query.push('}');
    // Bound concurrent CLI processes across project windows and kill a timed-out child.
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let operation = async {
        let _slot = SLOTS
            .acquire()
            .await
            .map_err(|_| "GitHub refresh unavailable")?;
        let executable = which::which("gh")
            .or_else(|_| {
                ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]
                    .into_iter()
                    .find_map(|path| which::which(path).ok())
                    .ok_or(which::Error::CannotFindBinaryPath)
            })
            .map_err(|_| "Install GitHub CLI (gh) to refresh PR status")?;
        let output = tokio::process::Command::new(executable)
            .args([
                "api",
                "graphql",
                "--hostname",
                "github.com",
                "-f",
                &format!("query={query}"),
            ])
            .env("GH_PROMPT_DISABLED", "1")
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output()
            .await
            .map_err(|error| {
                if error.kind() == ErrorKind::NotFound {
                    "Install GitHub CLI (gh) to refresh PR status"
                } else {
                    "Could not run GitHub CLI"
                }
            })?;
        // gh can exit nonzero while returning useful partial GraphQL data. Never forward
        // CLI stderr or arbitrary API text (user environment can enable HTTP debugging).
        let response: Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| "GitHub request failed; check gh auth status and connectivity")?;
        let data = &response["data"];
        let login = data["viewer"]["login"]
            .as_str()
            .ok_or("GitHub request failed; check gh auth status and connectivity")?;
        Ok::<_, &str>(
            (0..urls.len())
                .map(|i| {
                    let status = classify(&data[format!("p{i}")]["pullRequest"], login);
                    let error = status
                        .is_none()
                        .then_some("PR status unavailable; check repository access");
                    StatusResult { status, error }
                })
                .collect(),
        )
    };
    tokio::time::timeout(Duration::from_secs(30), operation)
        .await
        .map_err(|_| "GitHub request timed out".to_string())?
        .map_err(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn bounds_urls_to_github_and_valid_path_parts() {
        assert!(valid_repository(" https://github.com/acme/repo.name/ "));
        assert!(!valid_repository("https://github.com/acme/.."));
        assert!(pull_parts("https://github.com/acme/repo/pull/42").is_some());
        assert!(pull_parts("https://example.com/acme/repo/pull/42").is_none());
        assert!(pull_parts("https://github.com/acme/repo/pull/2147483648").is_none());
    }

    #[test]
    fn distinguishes_review_requests_from_head_changes() {
        let mut pr = json!({"state":"OPEN", "viewerDidAuthor":false, "headRefOid":"next",
            "viewerLatestReview":{"submittedAt":"yesterday", "commit":{"oid":"old"}}});
        assert_eq!(classify(&pr, "me").unwrap().state, "changed");
        pr["reviewRequests"] = json!({"nodes":[{"requestedReviewer":{"login":"ME"}}]});
        assert_eq!(classify(&pr, "me").unwrap().state, "review");
        pr["state"] = json!("MERGED");
        assert_eq!(classify(&pr, "me").unwrap().state, "merged");
    }
}
