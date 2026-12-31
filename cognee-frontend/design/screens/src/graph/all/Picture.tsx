import { Button, cn } from "@cognee-ui/core";
import { Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { Along } from "../Along";
import type { Shine } from "../shine";
import type { Lights } from "./lights";
import { FAINT, GONE, LIT, PLAIN, type Inks } from "./paint";
import type { Stage } from "./stage";

/** Draws this part again whenever the picture moved. */
export const useMoved = (stage: Stage) => useSyncExternalStore(stage.on, stage.now);

/** Another number whenever the page is dressed anew, also when the computer turns dark by itself. */
export function useDress(): number {
  const [times, setTimes] = useState(0);
  useEffect(() => { const watch = new MutationObserver(() => setTimes((all) => all + 1)); watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-brand"] }); return () => watch.disconnect(); }, []);
  return times;
}

/** The colours of the theme, as they are now. */
export function inksOf(element: Element): Inks { const style = getComputedStyle(element), ink = (name: string) => style.getPropertyValue(`--ui-${name}`); return { person: ink("person"), agent: ink("agent"), system: ink("system"), line: ink("line-strong"), surface: ink("surface"), foreground: ink("foreground"), primary: ink("primary") }; }

interface PictureProps {
  stage: Stage;
  label: string;
  open: number | null;
  lights: Lights | null;
  /** What `lights` are made of. */
  shine: Shine | null;
  /** Somebody pressed a thing, or beside all of them. */
  onPress: (one: number | null, at: { x: number; y: number }) => void;
  /** The browser cannot draw it, or has stopped to. */
  onBlind: () => void;
  /** There are discs around the groups, and all of them belong to the whole. */
  discs?: boolean;
  /** Something other than a thing can be pressed here. */
  pressable?: (at: { x: number; y: number }) => boolean;
  /** Behind the dots. */
  under?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Picture({ stage, label, open, lights, shine, onPress, onBlind, discs = false, pressable, under, children, className }: PictureProps) {
  const t = useTranslations("graph.whole"), dress = useDress(), frame = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), [over, setOver] = useState<number | null>(null);
  const latest = useRef({ onPress, onBlind, pressable });
  latest.current = { onPress, onBlind, pressable };
  useEffect(() => {
    const box = frame.current!, board = canvas.current!, measure = () => { if (box.clientWidth) stage.resize(box.clientWidth, box.clientHeight); };
    stage.discs = discs;
    if (!stage.begin(board, inksOf(box))) { latest.current.onBlind(); return; }
    measure();
    const watch = new ResizeObserver(measure), lost = (event: Event) => { event.preventDefault(); latest.current.onBlind(); };
    watch.observe(box);
    board.addEventListener("webglcontextlost", lost);
    return () => { watch.disconnect(); board.removeEventListener("webglcontextlost", lost); stage.end(); };
  }, [stage, discs]);
  useEffect(() => { const later = setTimeout(() => { if (frame.current) stage.dress(inksOf(frame.current)); }); return () => clearTimeout(later); }, [stage, dress]);

  useEffect(() => {
    const board = frame.current!, held = new Map<number, { x: number; y: number }>();
    let moved = 0, two = false;
    const spot = (event: { clientX: number; clientY: number }) => { const box = board.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
    const own = (event: Event) => event.target instanceof Element && !!event.target.closest("[data-own]");
    const down = (event: PointerEvent) => { if (own(event) || event.button > 0) return; if (!held.size) { moved = 0; two = false; } held.set(event.pointerId, spot(event)); if (held.size > 1) two = true; board.setPointerCapture(event.pointerId); setOver(null); };
    const move = (event: PointerEvent) => {
      const now = spot(event), was = held.get(event.pointerId);
      if (!was) { if (event.pointerType === "mouse" && !own(event)) { const one = stage.flying ? null : stage.hit(now.x, now.y, 8); setOver(one); board.style.cursor = one === null && !latest.current.pressable?.(now) ? "" : "pointer"; } return; }
      const other = [...held].find(([id]) => id !== event.pointerId)?.[1];
      moved += Math.abs(now.x - was.x) + Math.abs(now.y - was.y);
      if (other) { stage.zoomBy(Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y)), (now.x + other.x) / 2, (now.y + other.y) / 2); stage.shift((now.x - was.x) / 2, (now.y - was.y) / 2); }
      else if (moved > 4) stage.shift(now.x - was.x, now.y - was.y);
      held.set(event.pointerId, now);
    };
    const up = (event: PointerEvent) => { if (!held.delete(event.pointerId) || held.size || moved > 4 || two || event.type !== "pointerup") return; const at = spot(event); latest.current.onPress(stage.hit(at.x, at.y), at); };
    const wheel = (event: WheelEvent) => { event.preventDefault(); const { x, y } = spot(event); stage.zoomBy(Math.exp(-Math.max(-60, Math.min(60, event.deltaY * (event.deltaMode ? 16 : 1))) * (event.ctrlKey ? 0.012 : 0.004)), x, y); };
    const away = () => { setOver(null); };
    const twice = (event: MouseEvent) => { if (own(event)) return; const { x, y } = spot(event), to = stage.toGraph(x, y); if (stage.hit(x, y) === null) stage.flyTo({ ...to, zoom: Math.min(44, stage.camera.zoom * 2.2) }); };
    board.addEventListener("pointerdown", down); board.addEventListener("pointermove", move); board.addEventListener("pointerup", up); board.addEventListener("pointercancel", up); board.addEventListener("pointerleave", away); board.addEventListener("wheel", wheel, { passive: false }); board.addEventListener("dblclick", twice);
    return () => { board.removeEventListener("pointerdown", down); board.removeEventListener("pointermove", move); board.removeEventListener("pointerup", up); board.removeEventListener("pointercancel", up); board.removeEventListener("pointerleave", away); board.removeEventListener("wheel", wheel); board.removeEventListener("dblclick", twice); };
  }, [stage]);

  function press(event: KeyboardEvent) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = 90, does: Record<string, () => void> = { ArrowLeft: () => stage.shift(step, 0), ArrowRight: () => stage.shift(-step, 0), ArrowUp: () => stage.shift(0, step), ArrowDown: () => stage.shift(0, -step), "+": () => stage.zoomBy(1.4), "=": () => stage.zoomBy(1.4), "-": () => stage.zoomBy(1 / 1.4), "0": () => stage.showAll(), Escape: () => onPress(null, { x: -1, y: -1 }) };
    if (does[event.key]) { event.preventDefault(); does[event.key](); }
  }
  return (
    <div className={cn("relative overflow-hidden rounded-card border border-line bg-surface", className)}>
      <div ref={frame} tabIndex={0} role="group" aria-label={`${label} ${t("keys")}`} onKeyDown={press} className="absolute inset-0 cursor-grab touch-none select-none outline-offset-[-3px] active:cursor-grabbing">
        {under}
        <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
        {lights && lights.paths.length > 0 && <Lit stage={stage} paths={lights.paths} shine={shine} />}
        <Names stage={stage} open={open ?? lights?.open ?? null} over={over} />
        {children}
        <div data-own className="absolute bottom-2 right-2 flex gap-1">
          <Button size="icon" aria-label={t("whole")} onClick={() => stage.showAll()}><Maximize aria-hidden className="size-4" /></Button>
          <Button size="icon" aria-label={t("smaller")} onClick={() => stage.zoomBy(1 / 1.6)}><Minus aria-hidden className="size-4" /></Button>
          <Button size="icon" aria-label={t("larger")} onClick={() => stage.zoomBy(1.6)}><Plus aria-hidden className="size-4" /></Button>
        </div>
      </div>
    </div>
  );
}

/** The arrows and dots on what is lit. They go along when the picture moves. */
function Lit({ stage, paths, shine }: { stage: Stage; paths: Lights["paths"]; shine: Shine | null }) {
  useMoved(stage);
  const { x, y } = stage.laid, spot = (one: number) => stage.toScreen(x[one], y[one]);
  return <svg aria-hidden width="100%" height="100%" className="pointer-events-none absolute inset-0"><Along paths={paths.map(([a, b]) => ({ a: spot(a), b: spot(b) }))} arrows={shine?.arrows} passes={shine?.passes} /></svg>;
}

interface Named { one: number; dx: number; dy: number }
/** Letters of other scripts are about twice as wide. */
const wideOf = (name: string) => [...name].reduce((sum, letter) => sum + (letter > "\u2e80" ? 13 : 7), 0);

/** The names that fit, the most connected first. Where there are too many for all names, a few are told even though they cover the dots around them: they say what the picture is about. They are chosen again a few times a second and go along with their dots in between. */
function choose(stage: Stage, open: number | null, over: number | null): Named[] {
  const { graph, laid, wide, high, states } = stage, taken: [number, number, number, number][] = [[wide - 152, wide, high - 56, high], ...[...stage.covered.values()].flat()], named: Named[] = [], quiet = open !== null;
  const room = Math.min(70, Math.floor((wide * high) / 9000)), found: number[] = [];
  const inside = (one: number) => { const at = stage.toScreen(laid.x[one], laid.y[one]); return at.x > 0 && at.x < wide && at.y > 0 && at.y < high; };
  for (const one of [over, open, ...stage.ends]) if (one !== null && (one === over || inside(one)) && states[one] !== GONE && !found.includes(one)) found.push(one);
  const must = found.length;
  // Those that are lit come before the others, and those that are faint have no name.
  if (quiet || stage.lit.size) { for (let at = 0; at < graph.count && found.length < 160; at++) { const one = graph.order[at]; if (states[one] >= LIT && inside(one)) found.push(one); } }
  else for (let at = 0; at < graph.count && found.length < 220; at++) { const one = graph.order[at]; if (states[one] >= PLAIN && stage.visible(one) && inside(one)) found.push(one); }
  const sure = must + (found.length > room ? Math.ceil(room / 5) : 0), seen = new Set<number>(), dots = found.slice(0, 120).map((one) => ({ one, size: stage.size(one), ...stage.toScreen(laid.x[one], laid.y[one]) })).filter(({ size }) => size > 4);
  for (const [nth, one] of found.entries()) {
    if (named.length >= room) break;
    if (seen.has(one) || (states[one] === FAINT && nth >= must)) continue;
    seen.add(one);
    const { x, y } = stage.toScreen(laid.x[one], laid.y[one]), size = stage.size(one), half = wideOf(graph.short[one]) / 2 + 4;
    const places = [[0, size + 14], [0, -size - 6], [size + half + 1, 4], [-size - half - 1, 4]].map(([dx, dy]) => ({ dx, dy, box: [x + dx - half, x + dx + half, y + dy - 13, y + dy + 5] as [number, number, number, number] }));
    const free = places.filter(({ box }) => box[0] >= 0 && box[1] <= wide && box[2] >= 0 && box[3] <= high && !taken.some((other) => box[0] < other[1] && box[1] > other[0] && box[2] < other[3] && box[3] > other[2]));
    const covers = (box: [number, number, number, number]) => dots.reduce((sum, dot) => sum + (dot.one !== one && dot.x + dot.size > box[0] && dot.x - dot.size < box[1] && dot.y + dot.size > box[2] && dot.y - dot.size < box[3] ? stage.weight[dot.one] + 0.1 : 0), 0);
    const best = free.map((place) => ({ place, cost: covers(place.box) })).reduce<{ place: (typeof places)[number]; cost: number } | null>((a, b) => (a && a.cost <= b.cost ? a : b), null);
    const place = best && (best.cost === 0 || nth < sure) ? best.place : nth < must ? { ...places[0], dx: Math.max(half - x, Math.min(wide - half - x, 0)) } : undefined;
    if (!place) continue;
    taken.push(place.box);
    named.push({ one, dx: place.dx, dy: place.dy });
  }
  return named;
}

function Names({ stage, open, over }: { stage: Stage; open: number | null; over: number | null }) {
  const version = useMoved(stage), held = useRef<{ at: number; names: Named[]; key: string }>({ at: 0, names: [], key: "" }), [, again] = useState(0);
  const key = `${open} ${over} ${stage.lit.size}`, now = performance.now(), due = now - held.current.at > 140 || held.current.key !== key;
  if (due && stage.wide) held.current = { at: now, names: choose(stage, open, over), key };
  // Once more when it has come to rest.
  useEffect(() => { if (due) return; const later = setTimeout(() => again((all) => all + 1), 160); return () => clearTimeout(later); }, [version, due]);
  return (
    <svg aria-hidden width="100%" height="100%" className="pointer-events-none absolute inset-0">
      {held.current.names.map(({ one, dx, dy }) => { const { x, y } = stage.toScreen(stage.laid.x[one], stage.laid.y[one]); return <text key={one} x={x + dx} y={y + dy} textAnchor="middle" strokeWidth="4" paintOrder="stroke" className={cn("fill-foreground stroke-surface text-caption", (one === open || one === over) && "font-semibold", stage.graph.codes[stage.graph.type[one]] && "font-code")}>{stage.graph.short[one]}</text>; })}
    </svg>
  );
}
