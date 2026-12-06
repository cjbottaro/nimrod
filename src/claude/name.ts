import { sessionName } from '../session-naming';

export function claudeSessionName(value: string): string {
  const name = sessionName(value);
  if (new TextEncoder().encode(name).length > 512 || /[\u0080-\u009f]/u.test(name))
    throw new Error('Use a single-line Claude session name of at most 512 UTF-8 bytes without control characters.');
  return name;
}
