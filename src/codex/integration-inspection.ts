import { mcpConnectionLabel, type McpSnapshot } from '../mcp-inspector';
import { mcpReport, mcpServerKey } from './command-reports';
import { record } from './protocol';
import type { CodexSession } from './session';

export async function codexMcpPage(session: CodexSession, current: () => boolean, detail: 'summary' | 'full'): Promise<McpSnapshot | undefined> {
  const servers = await session.inspectMcp(current, detail === 'full');
  if (!servers) return;
  return { count: servers.length, items: detail === 'summary' ? [] : servers.map(server => ({
    id: mcpServerKey(server), label: String(server.name), badge: mcpConnectionLabel(server.runtimeStatus),
    detail: `${Object.keys(record(server.tools, 'MCP tools')).length} tools · Auth: ${server.authStatus}`,
    inspection: { fields: [], text: mcpReport([server], true) }, run() {},
  })), notice: servers.length ? undefined : 'No MCP servers reported by Codex.' };
}
