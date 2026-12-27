import { mcpConnectionLabel, type McpServerRow, type McpSnapshot } from '../mcp-inspector';
import type { RpcRecord } from '../json-rpc-connection';
import { mcpReport, mcpServerKey } from './command-reports';
import { record } from './protocol';
import type { CodexSession } from './session';

function row(session: CodexSession, server: RpcRecord): McpServerRow {
  const name = String(server.name);
  const id = mcpServerKey(server);
  return {
    id, label: name, badge: mcpConnectionLabel(server.runtimeStatus),
    detail: `${Object.keys(record(server.tools, 'MCP tools')).length} tools · Auth: ${server.authStatus}`,
    inspection: { fields: [], text: mcpReport([server], true) }, run() {},
    serverActions: [{ label: 'Check connection', pending: 'Checking connection…', async execute(current) {
      const servers = await session.inspectMcp(current, true, name);
      if (!servers) return;
      if (servers.length !== 1 || mcpServerKey(servers[0]) !== id) throw new Error('Codex did not return a status for exactly the selected MCP server.');
      return row(session, servers[0]);
    } }],
  };
}

export async function codexMcpPage(session: CodexSession, current: () => boolean, detail: 'summary' | 'full'): Promise<McpSnapshot | undefined> {
  const servers = await session.inspectMcp(current, detail === 'full');
  if (!servers) return;
  return { count: servers.length, items: detail === 'summary' ? [] : servers.map(server => row(session, server)),
    notice: servers.length ? undefined : 'No MCP servers reported by Codex.',
    reload: detail === 'full' ? {
      label: 'Reload Codex MCP configuration',
      description: 'Applies to all loaded threads on this Codex daemon.',
      pending: 'Reloading MCP configuration…',
      execute: () => session.reloadMcpConfiguration(),
    } : undefined };
}
