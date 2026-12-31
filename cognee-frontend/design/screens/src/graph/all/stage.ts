import { FAINT, GONE, LIT, OPEN, painter, PLAIN, sizeOf, type Camera, type Inks, type Painter } from "./paint";
import type { Graph } from "./data";
import type { Laid } from "./lay";
import type { Lights } from "./lights";

export interface Box { left: number; right: number; top: number; bottom: number }
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (part: number) => (part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2);
export const CLOSEST = 44;
/** From here on the things around the open one can be told apart, as pixels for one step of the layout. */
const READABLE = 7;

/** Where one looks at the graph from, and what draws it. React only hears that something has moved. */
export class Stage {
  camera: Camera = { x: 0, y: 0, zoom: 1 };
  wide = 0; high = 0; version = 0;
  /** How open each group is, from 0 to 1. */
  shown = new Float32Array(32).fill(1);
  /** Where other things stand on the picture, so that no name is put there: left, right, top, bottom. */
  readonly covered = new Map<string, [number, number, number, number][]>();
  states: Uint8Array; lit: ReadonlySet<number> = new Set();
  /** The open one, or both ends of a way. */
  ends: number[] = [];
  readonly weight: Float32Array; readonly least: number;
  /** Before anything is moved by hand the whole graph stays in sight, also when the window changes. */
  private untouched = true;
  private paint: Painter | null = null;
  private listeners = new Set<() => void>();
  private frame = 0; private flight = 0;

  constructor(readonly graph: Graph, readonly laid: Laid) {
    const most = Math.max(1, ...graph.order.length ? [graph.links[graph.order[0]]] : []);
    this.weight = Float32Array.from(graph.links, (links) => Math.sqrt(links / most));
    this.states = new Uint8Array(graph.count).fill(PLAIN);
    this.least = graph.count > 12_000 ? 1 : graph.count > 3_000 ? 1.3 : 2.2;
  }

  /** False where the browser has no way to draw it. */
  begin(canvas: HTMLCanvasElement, inks: Inks): boolean {
    const { graph, laid } = this;
    this.paint = painter(canvas, { ...laid, weight: this.weight, look: (one) => graph.looks[graph.type[one]], ring: graph.datasets.map((sets) => (sets.length > 1 ? 1 : 0)), pairs: graph.pairs });
    if (!this.paint) return false;
    this.paint.dress(inks);
    this.paint.mark(this.states, this.lit);
    this.ask();
    return true;
  }
  end() { cancelAnimationFrame(this.frame); cancelAnimationFrame(this.flight); this.frame = this.flight = 0; this.paint?.end(); this.paint = null; }
  dress(inks: Inks) { this.paint?.dress(inks); this.ask(); }
  mark(states: Uint8Array, lit: ReadonlySet<number>) { this.states = states; this.lit = lit; this.ends = []; states.forEach((state, one) => { if (state === OPEN) this.ends.push(one); }); this.paint?.mark(states, lit); this.ask(); }

  on = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  now = () => this.version;
  /** Draws once at the next frame, however often it is asked. */
  ask() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.version++;
      for (const listener of this.listeners) listener();
      if (this.wide) this.paint?.draw(this.camera, this.wide, this.high, Math.min(2, devicePixelRatio), this.least, this.shown);
    });
  }

  resize(wide: number, high: number) { this.wide = wide; this.high = high; if (this.untouched) this.camera = this.fitting(this.whole()); this.ask(); }
  /** The groups are drawn as discs, which reach farther than the things in them. */
  discs = false;
  private points: Box | null = null; private rims: Box | null = null;
  whole(): Box {
    const points = this.points ??= this.around(null);
    return this.discs ? this.rims ??= this.laid.groups.reduce((box, { x, y, r }) => ({ left: Math.min(box.left, x - r), right: Math.max(box.right, x + r), top: Math.min(box.top, y - r), bottom: Math.max(box.bottom, y + r) }), points) : points;
  }
  /** What encloses these things, or everything. */
  around(those: Iterable<number> | null): Box {
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }, { x, y } = this.laid;
    const add = (one: number) => { box.left = Math.min(box.left, x[one]); box.right = Math.max(box.right, x[one]); box.top = Math.min(box.top, y[one]); box.bottom = Math.max(box.bottom, y[one]); };
    if (those) for (const one of those) add(one); else for (let one = 0; one < x.length; one++) add(one);
    return box.left > box.right ? { left: -1, right: 1, top: -1, bottom: 1 } : box;
  }
  /** What is left free at the edges. */
  private get pad() { return Math.min(48, this.wide * 0.07, this.high * 0.1); }
  fitting({ left, right, top, bottom }: Box, closest = 22): Camera { const { pad } = this; return { x: (left + right) / 2, y: (top + bottom) / 2, zoom: Math.min(closest, (this.wide - 2 * pad) / Math.max(right - left, 1), (this.high - 2 * pad) / Math.max(bottom - top, 1)) }; }
  /** These things, all of them above the buttons at the lower edge. */
  aboveButtons(those: Iterable<number>, closest: number): Camera {
    const box = this.around(those), foot = 56, zoom = Math.min(this.fitting(box, closest).zoom, Math.max(1, this.high - foot - 2 * this.pad) / Math.max(box.bottom - box.top, 1));
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 + foot / 2 / zoom, zoom };
  }
  /** The same, moved so that no side stays empty while there is something on the other. All that was in sight still is. */
  filled(camera: Camera): Camera {
    const { left, right, top, bottom } = this.whole(), { pad } = this;
    const along = (at: number, from: number, to: number, size: number) => { const half = (size / 2 - pad) / camera.zoom; return to - from <= 2 * half ? (from + to) / 2 : Math.min(to - half, Math.max(from + half, at)); };
    return { x: along(camera.x, left, right, this.wide), y: along(camera.y, top, bottom, this.high), zoom: camera.zoom };
  }
  /** The thing with all it is connected with, or where that would be too small, the thing in the middle of most of it. */
  aroundOne(one: number): Camera {
    const { x, y } = this.laid, { to, start } = this.graph, near = to.subarray(start[one], start[one + 1]), all = this.fitting(this.around([one, ...near]), 24);
    const apart = [...near].map((other) => Math.max(Math.abs(x[other] - x[one]), Math.abs(y[other] - y[one]))).sort((a, b) => a - b), far = Math.min(22, Math.max(4, apart[Math.floor(apart.length * 0.7)] ?? 4));
    const most = this.fitting({ left: x[one] - far, right: x[one] + far, top: y[one] - far, bottom: y[one] + far }, 24);
    return all.zoom >= Math.min(READABLE, most.zoom) ? this.filled(all) : most;
  }
  get farthest() { return this.fitting(this.whole()).zoom * 0.7; }
  toScreen(x: number, y: number) { const { camera } = this; return { x: (x - camera.x) * camera.zoom + this.wide / 2, y: (y - camera.y) * camera.zoom + this.high / 2 }; }
  toGraph(x: number, y: number) { const { camera } = this; return { x: (x - this.wide / 2) / camera.zoom + camera.x, y: (y - this.high / 2) / camera.zoom + camera.y }; }

  private set(camera: Camera) { const { left, right, top, bottom } = this.whole(); this.camera = { x: Math.min(right, Math.max(left, camera.x)), y: Math.min(bottom, Math.max(top, camera.y)), zoom: Math.min(CLOSEST, Math.max(this.farthest, camera.zoom)) }; this.ask(); }
  stop() { cancelAnimationFrame(this.flight); this.flight = 0; }
  /** By hand, so whatever still moves stops. */
  shift(x: number, y: number) { this.stop(); this.untouched = false; this.set({ ...this.camera, x: this.camera.x - x / this.camera.zoom, y: this.camera.y - y / this.camera.zoom }); }
  /** Larger or smaller around a point of the screen, which stays where it is. */
  zoomBy(by: number, x = this.wide / 2, y = this.high / 2) {
    this.stop(); this.untouched = false;
    const spot = this.toGraph(x, y), zoom = Math.min(CLOSEST, Math.max(this.farthest, this.camera.zoom * by));
    this.set({ x: spot.x - (x - this.wide / 2) / zoom, y: spot.y - (y - this.high / 2) / zoom, zoom });
  }
  /** Over a long way it goes back first, so that one sees where it goes. */
  flyTo(to: Camera) {
    this.stop(); this.untouched = false;
    if (!this.wide || calm()) return this.set(to);
    const from = this.camera, far = Math.hypot(to.x - from.x, to.y - from.y) * Math.min(from.zoom, to.zoom) / Math.min(this.wide, this.high), back = Math.min(1.6, Math.log(Math.max(1, far))), long = 420 + 220 * Math.min(2.5, far + Math.abs(Math.log(to.zoom / from.zoom)) / 2), begun = performance.now();
    const go = (time: number) => {
      const part = Math.min(1, Math.max(0, (time - begun) / long)), done = ease(part);
      this.camera = { x: from.x + (to.x - from.x) * done, y: from.y + (to.y - from.y) * done, zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * done - back * Math.sin(Math.PI * done)) };
      this.ask();
      this.flight = part < 1 ? requestAnimationFrame(go) : 0;
    };
    this.flight = requestAnimationFrame(go);
  }
  get flying() { return this.flight !== 0; }
  showAll() { this.flyTo(this.fitting(this.whole())); this.untouched = true; }

  size(one: number) { return sizeOf(this.weight[one], this.camera.zoom, this.least); }
  /** Whether it can be seen now, where it stands. */
  visible(one: number) { return this.states[one] !== GONE && (this.states[one] >= LIT || (this.states[one] !== FAINT && this.shown[this.laid.group[one]] > 0.5)); }
  /** The nearest thing within reach of a finger. */
  hit(x: number, y: number, reach = 16): number | null {
    const spot = this.toGraph(x, y), { x: xs, y: ys } = this.laid, zoom = this.camera.zoom;
    let best: number | null = null, least = Infinity;
    for (let one = 0; one < xs.length; one++) {
      const dx = (xs[one] - spot.x) * zoom, dy = (ys[one] - spot.y) * zoom;
      if (dx > 40 || dx < -40 || dy > 40 || dy < -40 || this.states[one] === GONE || (this.states[one] < LIT && this.shown[this.laid.group[one]] < 0.5)) continue;
      const far = Math.hypot(dx, dy) - this.size(one);
      if (far < Math.min(reach, least)) { least = far; best = one; }
    }
    return best;
  }
}

/** The open thing, what it is connected with, and the rest behind them. `kept`: null for all. `lights` stand out also where they were taken away. */
export function statesOf(graph: Graph, { open, way, lights, kept, type }: { open: number | null; way?: number[]; lights?: Lights | null; kept?: ArrayLike<number> | null; type?: number | null }): { states: Uint8Array; lit: Set<number> } {
  const { count, start, to, link } = graph, lit = new Set<number>(lights?.links), states = new Uint8Array(count), quiet = open !== null || !!way?.length || !!lights;
  for (let one = 0; one < count; one++) states[one] = kept && !kept[one] ? GONE : quiet || (typeof type === "number" && graph.type[one] !== type) ? FAINT : PLAIN;
  if (way?.length) way.forEach((one, nth) => { states[one] = nth === 0 || nth === way.length - 1 ? OPEN : LIT; if (nth) for (let at = start[one]; at < start[one + 1]; at++) if (to[at] === way[nth - 1]) lit.add(link[at]); });
  else if (open !== null) { for (let at = start[open]; at < start[open + 1]; at++) if (states[to[at]] !== GONE) { states[to[at]] = LIT; lit.add(link[at]); } states[open] = OPEN; }
  else if (lights) { for (const one of lights.things) states[one] = LIT; if (lights.open !== null) states[lights.open] = OPEN; }
  return { states, lit };
}
