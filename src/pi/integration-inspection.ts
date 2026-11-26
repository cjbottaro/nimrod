import { mcpConnectionLabel, type McpServerRow, type McpSnapshot } from '../mcp-inspector';
import type { McpStatusReport } from './mcp-status';
import type { PiSession } from './session';

type Server = McpStatusReport['servers'][number];
function row(session: PiSession, server: Server): McpServerRow {
  const state = mcpConnectionLabel(server.state);
  return {
    id: server.name, label: server.name, badge: state,
    detail: `${server.toolCount === undefined ? 'Tool count unavailable' : `${server.toolCount} tools`} · ${server.exposure}`, keywords: server.details,
    inspection: { fields: [['Connection', state], ['Exposure', server.exposure], ['Tools', server.toolCount === undefined ? 'Not reported' : String(server.toolCount)]],
      text: server.details || (server.state === 'disconnected' ? 'Pi reconnects this server on its next call.' : server.state === 'needs sign-in' ? 'Sign in from the Pi TUI.' : undefined) }, run() {},
    serverActions: ['failed', 'disconnected', 'closed'].includes(server.state) ? [{ label: 'Reconnect', pending: 'Reconnecting…', async execute(current) {
      const report = await session.reconnectMcp(server.name, current);
      const updated = report?.servers.find(candidate => candidate.name === server.name);
      return updated && row(session, updated);
    } }] : [],
  };
}

export async function piMcpPage(session: PiSession, current: () => boolean, detail: 'summary' | 'full'): Promise<McpSnapshot | undefined> {
  if (!current() || detail === 'summary' && !session.advertisesMcpStatus) return;
  const report = await session.inspectMcp();
  const attention = new Set(['failed', 'needs sign-in', 'disconnected']);
  return { count: report.servers.length, items: [
    ...[...report.servers].sort((a, b) => Number(attention.has(b.state)) - Number(attention.has(a.state))).map(server => row(session, server)),
    ...(report.diagnostics.length ? [{ id: ':diagnostics', label: 'Configuration diagnostics', detail: `${report.diagnostics.length} reported entries`, inspection: { fields: [] as [string, string][], text: report.diagnostics.join('\n\n') }, run() {} }] : []),
  ], notice: report.servers.length || report.diagnostics.length ? undefined : 'No MCP servers reported by Pi.' };
}
