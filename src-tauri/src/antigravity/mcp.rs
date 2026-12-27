use super::{antigravity_executable, cli};
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct Server {
    name: String,
    transport: String,
    enabled: bool,
}

// The final column may contain credentials, arguments or URLs. Project the
// CLI's padded metadata columns on the native side; never forward raw output.
fn servers(output: &str) -> Result<Vec<Server>, &'static str> {
    const INVALID: &str = "Unrecognized Antigravity MCP server list format";
    let mut lines = output.trim_end_matches(['\r', '\n']).lines();
    let header = lines.next().ok_or(INVALID)?;
    if header == "No MCP servers configured." && lines.next().is_none() {
        return Ok(vec![]);
    }
    if !header
        .split_ascii_whitespace()
        .eq(["NAME", "TYPE", "STATUS", "COMMAND/URL"])
    {
        return Err(INVALID);
    }
    let ty = header.find("TYPE").ok_or(INVALID)?;
    let status = header.find("STATUS").ok_or(INVALID)?;
    let end = header.find("COMMAND/URL").ok_or(INVALID)?;
    let mut rows = vec![];
    let mut seen = HashSet::new();
    for line in lines {
        let mut chars = line.chars();
        let name_col: String = chars.by_ref().take(ty).collect();
        let type_col: String = chars.by_ref().take(status - ty).collect();
        let status_col: String = chars.by_ref().take(end - status).collect();
        let name = name_col.trim_end();
        let transport = type_col.trim_end();
        if name.is_empty()
            || name.chars().any(char::is_control)
            || !name_col.ends_with(' ')
            || !type_col.ends_with(' ')
            || !matches!(transport, "stdio" | "http")
            || !seen.insert(name.to_owned())
        {
            return Err(INVALID);
        }
        let enabled = match status_col.trim_end() {
            "enabled" => true,
            "disabled" => false,
            _ => return Err(INVALID),
        };
        rows.push(Server {
            name: name.to_owned(),
            transport: transport.to_owned(),
            enabled,
        });
    }
    if rows.is_empty() {
        return Err(INVALID);
    }
    Ok(rows)
}

#[tauri::command]
pub(crate) async fn antigravity_mcp_servers(
    app: tauri::AppHandle,
    window: crate::project_owner::ProjectWindow,
) -> Result<Vec<Server>, String> {
    let cwd = cli::project(&app, &window)?;
    let exe = antigravity_executable(&app).ok_or("Antigravity CLI not found")?;
    let report = cli::run(&exe, Some(&cwd), &["mcp", "list"], &[]).await?;
    if !report.status.success() || !report.stderr.trim().is_empty() {
        return Err(
            "Antigravity could not list its MCP configuration. Check agy mcp list in this project."
                .into(),
        );
    }
    servers(&report.stdout).map_err(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    const HEADER: &str = "NAME         TYPE   STATUS    COMMAND/URL\n";
    #[test]
    fn exposes_only_name_transport_and_enablement() {
        let rows = servers(&format!("{HEADER}probe-http   http   enabled   https://example.invalid/?token=secret\nprobe-stdio  stdio  disabled  /bin/false --secret\n")).unwrap();
        assert_eq!(
            serde_json::to_value(rows).unwrap(),
            serde_json::json!([
            {"name":"probe-http","transport":"http","enabled":true}, {"name":"probe-stdio","transport":"stdio","enabled":false}])
        );
        assert!(servers("No MCP servers configured.\n").unwrap().is_empty());
    }
    #[test]
    fn malformed_or_duplicated_rows_are_not_a_partial_count() {
        for output in [
            "",
            HEADER,
            "unrecognized output",
            &format!("{HEADER}bad line"),
            &format!("{HEADER}same         http   enabled   x\nsame         stdio  enabled   y"),
        ] {
            assert!(servers(output).is_err());
        }
    }
}
