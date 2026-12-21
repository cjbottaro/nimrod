import { invoke } from '@tauri-apps/api/core';

const playbackIcons = {
  Play: 'M6 3.5v13l10-6.5z',
  Pause: 'M5 4h3.5v12H5z M11.5 4H15v12h-3.5z',
  'Cancel loading': 'M10 2a8 8 0 1 1-8 8h2a6 6 0 1 0 6-6z',
} as const;

interface AudioControl {
  node: HTMLButtonElement;
  dispose(): void;
}

export function createTranscriptAudio(document: Document, listen: (button: HTMLButtonElement, click: (event: Event) => void) => () => void,
  reportError: (name: string) => void,
) {
  // At most one clip's bytes and playback state are retained per conversation.
  let current: (() => void) | undefined;
  return {
    stop() { current?.(); },
    create(href: string, remote: boolean, name: string): AudioControl {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'utility-button audio-link-playback';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 20 20');
      svg.setAttribute('aria-hidden', 'true');
      const icon = document.createElementNS(svg.namespaceURI, 'path');
      svg.append(icon);
      node.append(svg);
      let audio: HTMLAudioElement | undefined;
      let url: string | undefined;
      let revision = 0;
      let loading = false;
      const label = (text: keyof typeof playbackIcons | 'Play loaded audio') => {
        icon.setAttribute('d', playbackIcons[text === 'Play loaded audio' ? 'Play' : text]);
        node.toggleAttribute('data-loading', text === 'Cancel loading');
        node.setAttribute('aria-label', `${text}: ${name}`);
        node.title = text === 'Play' && remote ? 'Play (loads audio from its original host)' : text;
      };
      label('Play');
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
