import { invoke } from '@tauri-apps/api/core';

interface AudioControl {
  node: HTMLButtonElement;
  dispose(): void;
}

export function createTranscriptAudio(document: Document, listen: (button: HTMLButtonElement, click: (event: Event) => void) => () => void,
  mutate: (node: HTMLElement, change: () => void) => void, reportError: (name: string) => void,
) {
  // At most one clip's bytes and playback state are retained per conversation.
  let current: (() => void) | undefined;
  return {
    stop() { current?.(); },
    create(href: string, remote: boolean, name: string): AudioControl {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'audio-link-playback';
      let audio: HTMLAudioElement | undefined;
      let url: string | undefined;
      let revision = 0;
      let loading = false;
      const label = (text: string) => {
        const change = () => {
          node.textContent = text;
          node.setAttribute('aria-label', `${text}: ${name}`);
        };
        if (node.isConnected) mutate(node, change); else change();
      };
      label('Play');
      if (remote) node.title = 'Load audio from its original host';
      const stop = () => {
        revision++;
        loading = false;
        const previous = audio;
        audio = undefined;
        if (previous) {
          if (!previous.paused) previous.pause();
          previous.removeAttribute('src');
          previous.load();
        }
        if (url) { URL.revokeObjectURL(url); url = undefined; }
        if (current === stop) current = undefined;
        label('Play');
      };
      const start = async () => {
        if (current !== stop) { current?.(); current = stop; }
        const attempt = ++revision;
        loading = true;
        label('Cancel loading');
        const fail = () => {
          if (revision !== attempt) return;
          stop();
          reportError(name);
        };
        try {
          if (!audio) {
            const bytes = new Uint8Array(await invoke<ArrayBuffer>('read_transcript_audio', { href, remote }));
            if (revision !== attempt) return;
            const type = ['audio/wav', 'audio/mpeg'][bytes[0]];
            if (!type || bytes.byteLength < 2) throw new Error('Audio unavailable');
            url = URL.createObjectURL(new Blob([bytes.subarray(1)], { type }));
            audio = document.createElement('audio');
            audio.src = url;
          }
          audio.onended = () => {
            if (revision === attempt) { loading = false; label('Play'); }
          };
          audio.onerror = fail;
          await audio.play();
          if (revision === attempt && loading) { loading = false; label('Pause'); }
        } catch (error) {
          if (revision !== attempt) return;
          if (audio && (error as Error | undefined)?.name === 'NotAllowedError') {
            // Some webviews require fresh activation after the asynchronous read.
            loading = false;
            label('Play loaded audio');
          } else fail();
        }
      };
      const unlisten = listen(node, event => {
        event.stopPropagation();
        if (loading) stop();
        else if (audio && !audio.paused && !audio.ended) { audio.pause(); label('Play'); }
        else void start();
      });
      return { node, dispose() { unlisten(); node.remove(); stop(); } };
    },
  };
}
