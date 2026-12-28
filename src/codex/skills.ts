import { isRecord, type RpcRecord } from '../json-rpc-connection';

export interface CodexSkill { name: string; path: string; description: string; }

const skillName = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value);

/** Only local, enabled and unambiguous slash spellings. Codex owns discovery and path resolution. */
export function codexSkills(entry: RpcRecord): CodexSkill[] {
  const enabled = (entry.skills as unknown[]).filter(isRecord).filter(skill => skill.enabled === true && skillName(skill.name));
  const counts = new Map<string, number>();
  for (const skill of enabled) {
    const key = (skill.name as string).toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return enabled.flatMap(({ name, path, description, shortDescription }) =>
    skillName(name) && counts.get(name.toLowerCase()) === 1 && typeof path === 'string'
      && path.startsWith('/') && path.endsWith('/SKILL.md') && !/[\u0000-\u001f]/.test(path)
      && new TextEncoder().encode(path).length <= 4096
      ? [{ name, path, description: [shortDescription, description].find((text): text is string => typeof text === 'string' && !!text.trim()) ?? 'Codex skill' }]
      : []);
}
