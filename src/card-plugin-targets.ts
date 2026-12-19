import type { CardPluginTarget, ToolCardData } from './card-plugin-api';
export function pluginTargets(value: unknown): readonly CardPluginTarget[] {
  if (value === undefined) return [{ backend: 'pi' }];
  if (!Array.isArray(value) || !value.length || value.length > 16) throw new Error('Invalid card plugin targets');
  return value.map(target => {
    if (!target || typeof target !== 'object' || Array.isArray(target) || Object.keys(target).some(key => !['backend', 'agent'].includes(key)) || (typeof target.backend !== 'string' || !/^[a-z]/.test(target.backend) || /[^a-z0-9-]/.test(target.backend) || target.backend.length > 128) || target.agent !== undefined && (typeof target.agent !== 'string' || !target.agent || target.agent.length > 128)) throw new Error('Invalid card plugin target');
    return { backend: target.backend, ...(target.agent === undefined ? {} : { agent: target.agent }) } as CardPluginTarget;
  });
}
export function targetSpecificity(targets: readonly CardPluginTarget[], data: Pick<ToolCardData, 'source'>): number {
  const source = data.source ?? { backend: 'pi' };
  return Math.max(0, ...targets.map(target => {
    if (target.agent !== undefined && target.agent !== source.agent) return 0;
    const rank = target.backend === source.backend ? 3 : target.backend === source.protocol ? 1 : 0;
    return rank && rank + Number(target.agent !== undefined);
  }));
}
export function matchesTarget(targets: readonly CardPluginTarget[], data: Pick<ToolCardData, 'source'>): boolean {
  return targetSpecificity(targets, data) > 0;
}
export function pluginKinds(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length || value.length > 50 || value.some(kind => typeof kind !== 'string' || !/^[a-z0-9_-]+$/.test(kind)) || new Set(value).size !== value.length) throw new Error('Invalid card plugin kinds');
  return [...value];
}
