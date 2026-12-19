// Browser module worker. Compile a single approved snapshot without running it.
// No access to the project filesystem or the live Solid owner.
import { compileExtension } from './extension-compiler';

self.onmessage = (event: MessageEvent<{ entry: string; files: Record<string, string> }>) => {
  try {
    const { code, css } = compileExtension(event.data.entry, event.data.files);
    postMessage({ code, css });
  } catch (error) {
    postMessage({ error: String(error).slice(0, 2000) });
  }
};
