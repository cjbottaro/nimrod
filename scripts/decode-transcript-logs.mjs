#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

// Read segments in append order. Unrelated records (including legacy captures) pass through verbatim.
const checkpoints = new Map();
const CHECKPOINT = 'capture.pi_codemode_checkpoint';
const DELTA = 'capture.pi_codemode_delta';
function decode(line) {
  const record = JSON.parse(line);
  if (record?.source?.backend !== 'pi') return line;
  const { event, payload } = record;
  if (event !== CHECKPOINT && event !== DELTA && event !== 'tool_execution_start' && event !== 'tool_execution_end') return line;
  const key = JSON.stringify([record.captureId, record.connectionId, record.sessionId, record.toolCallId]);
  if (event === 'tool_execution_start' || event === 'tool_execution_end') {
    checkpoints.delete(key);
    return line;
  }
  const native = payload?.native;
  if (native?.type !== 'tool_execution_update' || native.toolName !== 'codemode' || !Number.isSafeInteger(payload.checkpoint)) {
    throw new Error('invalid Codemode encoding');
  }
  if (event === CHECKPOINT) {
    const calls = native.partialResult?.details?.calls;
    if (!Array.isArray(calls) || calls.length > 1024) throw new Error('invalid Codemode checkpoint');
    checkpoints.set(key, { id: payload.checkpoint, calls });
  } else {
    const base = checkpoints.get(key);
    if (base?.id !== payload.checkpoint) throw new Error(`missing Codemode checkpoint ${payload.checkpoint} (capture ${record.captureId}, sequence ${record.sequence})`);
    const { length, changes } = payload;
    if (!Number.isInteger(length) || length < 0 || length > 1024 || !Array.isArray(changes) || native.partialResult?.details?.calls !== null) {
      throw new Error('invalid Codemode delta');
    }
    const calls = base.calls.slice(0, length);
    calls.length = length;
    for (const change of changes) {
      if (!Array.isArray(change) || change.length !== 2 || !Number.isInteger(change[0]) || change[0] < 0 || change[0] >= length) throw new Error('invalid Codemode call index');
      calls[change[0]] = change[1];
    }
    for (let i = 0; i < length; i++) if (!(i in calls)) throw new Error('incomplete Codemode delta');
    native.partialResult.details.calls = calls;
  }
  return JSON.stringify({ ...record, event: native.type, payload: native });
}

for (const path of process.argv.slice(2).length ? process.argv.slice(2) : ['-']) {
  const input = path === '-' ? process.stdin : createReadStream(path);
  let lineNo = 0;
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    lineNo++;
    if (!line.trim()) continue;
    let decoded;
    try { decoded = decode(line); }
    catch (error) {
      console.error(`${path}:${lineNo}: ${error.message}`);
      process.exitCode = 1;
      continue;
    }
    if (!process.stdout.write(decoded + '\n')) await once(process.stdout, 'drain');
  }
}
