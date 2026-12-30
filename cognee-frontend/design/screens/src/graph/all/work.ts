import type { Graph } from "./data";
import { lay, type Laid } from "./lay";

/** The places, worked out beside the page. Where the browser or the server's rules do not allow that, in the page. */
export function work({ count, pairs }: Graph, done: (laid: Laid) => void): () => void {
  let worker: Worker | null = null, later: ReturnType<typeof setTimeout> | undefined;
  const here = () => { worker?.terminate(); worker = null; later = setTimeout(() => done(lay(count, pairs))); };
  if (typeof Worker === "undefined") here();
  else try {
    worker = new Worker(new URL("./lay.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Laid>) => { worker?.terminate(); done(data); };
    worker.onerror = (event) => { event.preventDefault(); here(); };
    worker.postMessage({ count, pairs: Uint32Array.from(pairs) });
  } catch { here(); }
  return () => { worker?.terminate(); clearTimeout(later); };
}
