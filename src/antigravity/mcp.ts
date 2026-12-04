import { invoke } from '@tauri-apps/api/core';
import type { McpSnapshot } from '../mcp-inspector';

interface Server { name: string; transport: string; enabled: boolean; }
export async function antigravityMcpPage(current: () => boolean, detail: 'summary' | 'full'): Promise<McpSnapshot | undefined> {
  const servers = await invoke<Server[]>('antigravity_mcp_servers');
  if (!current()) return;
  return { count: servers.length, notice: servers.length ? undefined : 'No MCP servers configured in Antigravity.',
    items: detail === 'summary' ? [] : servers.map(({ name, transport, enabled }) => ({
      id: name, label: name, badge: enabled ? 'Enabled' : 'Disabled', detail: transport,
      inspection: { fields: [['Transport', transport], ['Configuration', enabled ? 'Enabled' : 'Disabled'],
        ['Connection', 'Not reported by the Antigravity CLI']] }, run() {},
    })) };
}
