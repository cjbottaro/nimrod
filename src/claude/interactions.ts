import { QuestionInteraction } from '../question-interaction';
import { PermissionPicker } from '../permission-picker';
import type { HarnessSessionHost } from '../harness-host';
import type { ClaudeClient, ClaudeEvent } from './client';
import { mcpConnectionLabel, type McpSnapshot } from '../mcp-inspector';

export function permissions(host: HarnessSessionHost) {
  const pending = new Map<string, AbortController>();
  const canPresent = () => host.lifetime.current() && !host.lifetime.closing() && host.ui.canPresent();
  const picker = new PermissionPicker<boolean>({
    canPresent,
    changed: host.effects.input,
    start: (d) => host.ui.palette.startRetainedSelection('Claude Code permission', d),
    banner(count, review) {
      if (!count) {
        host.effects.resolve('permission');
        return;
      }
      host.effects.notice({
        id: 'permission',
        operation: 'Claude Code permission',
        message: `Waiting for permission · ${count}`,
        presentation: 'pending-action',
        severity: 'info',
        dismissible: false,
        actions: [{ label: 'Review requests', enabled: canPresent, run: review }],
      });
    },
  });
  const inputOwner = host.id + ':claude-question';
  const questions = new QuestionInteraction({
    document: host.ui.document,
    canPresent,
    changed: host.effects.input,
    start: (d) => host.ui.palette.startRetainedSelection('Claude Code question', d),
    input: (q, v) => host.ui.dialogs.input(q, v, inputOwner, 'Submit answer'),
    cancelInput: () => host.ui.dialogs.cancel(inputOwner),
    error: (message) => host.effects.notice({ id: 'claude-answer', operation: 'Answer question', message }),
    banner(count, review) {
      if (!count) {
        host.effects.resolve('question');
        return;
      }
      host.effects.notice({
        id: 'question',
        operation: 'Claude Code question',
        message: `Waiting for input · ${count}`,
        presentation: 'pending-action',
        severity: 'info',
        dismissible: false,
        actions: [{ label: 'Answer question', enabled: canPresent, run: review }],
      });
    },
  });
  return {
    async request(c: ClaudeClient, e: Extract<ClaudeEvent, { kind: 'permission' }>) {
      const abort = new AbortController();
      pending.set(e.decision, abort);
      const preview = host.ui.document.createElement('pre');
      preview.textContent = `${e.name}\n${JSON.stringify(e.input, null, 2)}`;
      host.effects.attention('input', c.token, 'Claude Code', undefined, abort.signal);
      if (e.name === 'AskUserQuestion') {
        const prompts = (
          e.input as {
            questions?: {
              question: string;
              header?: string;
              multiSelect?: boolean;
              options: { label: string; description?: string }[];
            }[];
          }
        )?.questions;
        const answers: Record<string, string> = Object.create(null);
        let allow = !!prompts?.length;
        for (const q of prompts ?? []) {
          if (typeof q.question !== 'string' || !Array.isArray(q.options)) {
            allow = false;
            break;
          }
          const response = await questions.request(
            {
              question: q.question,
              header: q.multiSelect ? 'Enter the choices you want, or select one' : q.header,
              choices: q.options.map((o) => ({ label: o.label, detail: o.description })),
              freeform: true,
            },
            abort.signal,
          );
          if (!response) {
            allow = false;
            break;
          }
          answers[q.question] = response.answer;
        }
        if (
          !abort.signal.aborted &&
          host.lifetime.current() &&
          host.ownership.token === c.token &&
          !host.lifetime.closing()
        )
          await c.request('decision', { decision: e.decision, allow, answers });
        return;
      }
      const allow = await picker.request(
        preview,
        [
          { id: 'deny', label: 'Deny', value: false },
          { id: 'allow', label: 'Allow once', value: true },
        ],
        abort.signal,
      );
      if (
        !abort.signal.aborted &&
        host.ownership.token === c.token &&
        host.lifetime.current() &&
        !host.lifetime.closing()
      )
        await c.request('decision', { decision: e.decision, allow: allow === true });
    },
    retire(id: string) {
      pending.get(id)?.abort();
      pending.delete(id);
    },
    clear() {
      for (const p of pending.values()) p.abort();
      pending.clear();
    },
    setActive(active: boolean) {
      picker.setActive(active);
      questions.setActive(active);
    },
    dispose() {
      this.clear();
      picker.dispose();
      questions.dispose();
    },
  };
}
type Server = { name: string; status: string; source?: string; tools?: string[]; error?: string };
export async function inspect(c: ClaudeClient, current: () => boolean): Promise<McpSnapshot | undefined> {
  const servers = await c.request<Server[]>('mcp');
  if (!current()) return;
  const items = servers.map((s) => ({
    id: s.name,
    label: s.name,
    badge: mcpConnectionLabel(s.status),
    run() {},
    inspection: {
      fields: [
        ['Source', s.source ?? 'Not reported'],
        ['Status', s.status],
        ['Tools', s.tools?.join(', ') ?? 'Not reported'],
      ] as [string, string][],
      text: s.error,
    },
    serverActions:
      s.status === 'failed'
        ? [
            {
              label: 'Reconnect',
              pending: 'Reconnecting…',
              async execute(valid: () => boolean) {
                await c.request('reconnect', { name: s.name });
                return (await inspect(c, valid))?.items.find((i) => i.id === s.name);
              },
            },
          ]
        : [],
  }));
  return { count: items.length, items, notice: items.length ? undefined : 'Claude Code reports no MCP servers.' };
}
