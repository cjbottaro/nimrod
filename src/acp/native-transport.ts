import { Channel, invoke } from '@tauri-apps/api/core';
import type { AcpPacket } from './connection';

type AcpEvent = { kind: 'rpc'; value: unknown } | { kind: 'disconnected'; message: string };
export interface AcpTransport {
  start(token: string, receive: (packet: unknown) => void, disconnect: (message: string) => void): Promise<string>;
  write(token: string, message: AcpPacket): Promise<void>;
  stop(token: string): Promise<void>;
}

export function nativeAcpTransport(launch: (token: string, onEvent: Channel<AcpEvent>) => Promise<string>): AcpTransport {
  return {
    start(token, receive, disconnect) {
      const onEvent = new Channel<AcpEvent>();
      onEvent.onmessage = packet => { if (packet.kind === 'rpc') receive(packet.value); else disconnect(packet.message); };
      return launch(token, onEvent);
    },
    write: (token, message) => invoke('write_acp', { token, message }),
    stop: token => invoke('stop_acp', { token }),
  };
}
