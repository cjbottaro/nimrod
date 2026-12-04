import { antigravityHarness } from './antigravity/integration';
import { piHarness } from './pi/integration';
import { copilotHarness } from './copilot/integration';
import { claudeHarness } from './claude/integration';
import { codexHarness } from './codex/integration';
import { HarnessRegistry, registerHarnessMetadata } from './harness-registry';
import type { HarnessProjectHost } from './harness-host';

/** The only product composition list. New integrations implement the contracts
 * and add one registration here; shared consumers never enumerate harnesses.
 */
export const bundledHarnesses = [piHarness, copilotHarness, codexHarness, antigravityHarness, claudeHarness] as const;
// Also available in Settings/reference windows, before any project is created.
registerHarnessMetadata(bundledHarnesses);
export function createBundledHarnessRegistry(host: HarnessProjectHost): HarnessRegistry {
  return new HarnessRegistry(bundledHarnesses, host, 'pi');
}
