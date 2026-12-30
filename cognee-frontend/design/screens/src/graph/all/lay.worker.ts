import { lay } from "./lay";

// Beside the page, so that it stays free while the places are worked out.
self.onmessage = ({ data: { count, pairs } }: MessageEvent<{ count: number; pairs: Uint32Array }>) => self.postMessage(lay(count, pairs));
