import { PermissionPicker, type PermissionPickerUi } from '../permission-picker';
import type { CodexApproval, CodexApprovalDecision } from './protocol';

export interface CodexApprovalUi extends PermissionPickerUi { document: Document; }

export class CodexApprovalInteraction {
  private picker: PermissionPicker<CodexApprovalDecision>;
  constructor(private ui: CodexApprovalUi) { this.picker = new PermissionPicker(ui); }
  async request(request: CodexApproval, signal: AbortSignal): Promise<CodexApprovalDecision> {
    const preview = this.ui.document.createElement('div');
    const title = this.ui.document.createElement('h3');
    title.textContent = request.kind === 'command' ? 'Codex command approval' : 'Codex file-change approval';
    const content = this.ui.document.createElement('pre');
    content.textContent = JSON.stringify(request.native, null, 2); preview.append(title, content);
    const choices: { id: CodexApprovalDecision; label: string; detail: string }[] = [
      { id: 'accept', label: 'Allow once', detail: 'Approve this Codex request' },
      { id: 'acceptForSession', label: 'Allow for this session', detail: 'Use Codex’s session-scoped approval semantics' },
      { id: 'decline', label: 'Decline', detail: 'Decline this requested action' },
      { id: 'cancel', label: 'Cancel', detail: 'Cancel this Codex approval request' },
    ];
    return await this.picker.request(preview, choices.map(choice => ({ ...choice, value: choice.id })), signal) ?? 'cancel';
  }
  review(): void { this.picker.review(); }
  setActive(active: boolean): void { this.picker.setActive(active); }
  dispose(): void { this.picker.dispose(); }
}
