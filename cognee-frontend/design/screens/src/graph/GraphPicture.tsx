import { Button, cn } from "@cognee-ui/core";
import { Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent, type SVGProps } from "react";
import { useTranslations } from "use-intl";
import { Along, useCalm } from "./Along";
import { HOLLOW, lookOf, outline, shortName } from "./look";
import { namesThatFit, placeAll } from "./place";
import { useRoom } from "./room";
import { brightOf, nearOf, type Shine } from "./shine";
import { MOST_LISTED, type CodeKind, type GraphView } from "./types";

const FILLS = ["fill-person", "fill-agent", "fill-system", "fill-line-strong"];
function Mark({ types, type, code, x, y, size, strokeWidth = 1, className, ...rest }: { types: GraphView["types"]; type: string; code?: CodeKind; x: number; y: number; size: number; strokeWidth?: number } & Omit<SVGProps<SVGPathElement>, "x" | "y" | "type" | "strokeWidth">) {
  const { colour, shape } = lookOf(types, type, code), hollow = colour === HOLLOW;
  return <path d={outline(shape, x, y, hollow ? Math.max(4, size - 1) : size)} strokeWidth={hollow ? strokeWidth + 1.5 : strokeWidth} className={hollow ? cn(className, "fill-surface stroke-foreground") : cn(FILLS[colour], className)} {...rest} />;
}

export const TypeDot = ({ types, type, code }: { types: GraphView["types"]; type: string; /** Set for what comes from code. */ code?: CodeKind }) => <svg aria-hidden viewBox="0 0 14 14" className="size-3.5 shrink-0"><Mark types={types} type={type} code={code} x={7} y={7} size={5} strokeWidth={code ? 0 : 1} /></svg>;

interface Camera { zoom: number; x: number; y: number }
const WHOLE: Camera = { zoom: 1, x: 0, y: 0 }, PAD = 44, CLOSEST = 6, GLIDE = 500;
/** Where it goes stands this much above the middle, so that the buttons do not cover it. */
const ABOVE = 17;

interface GraphPictureProps { view: GraphView; types: GraphView["types"]; open: string | null; onOpen: (id: string | null) => void; /** The things on a way, in turn. It lights up in place of what the open one is connected with. */ way?: string[]; /** Lights up in place of what is open. */ shine?: Shine | null; className?: string }

/** The things as dots and their connections as lines. Everything in it can be reached in the lists beside it too. */
export function GraphPicture({ view, types, open, onOpen, way, shine = null, className }: GraphPictureProps) {
  const t = useTranslations("graph"), frame = useRef<HTMLDivElement>(null), buttons = useRef<HTMLDivElement>(null);
  const { wide, high } = useRoom(frame, { wide: 800, high: 560 }), room = useRoom(buttons, { wide: 92, high: 44 });
  const [camera, setCamera] = useState(WHOLE), [over, setOver] = useState<string | null>(null), calm = useCalm(), glide = useRef(0), now = useRef(camera);
  now.current = camera;
  const held = useRef<{ x: number; y: number; from: Camera; moved: boolean } | null>(null);
  const places = useMemo(() => placeAll(view.things.map(({ id }) => id), view.links), [view]);
  const { zoom } = camera, base = (id: string) => { const { x, y } = places.get(id)!; return { x: PAD + x * (wide - 2 * PAD), y: PAD + y * (high - 2 * PAD - 24) }; };
  const spot = (id: string) => { const at = base(id); return { x: wide / 2 + (at.x - wide / 2) * zoom + camera.x, y: high / 2 + (at.y - high / 2) * zoom + camera.y }; };
  const wanted = shine ? shine.open : open, shown = wanted !== null && places.has(wanted) ? wanted : null;
  const bright = way ? new Set(way) : shine ? brightOf(view, shine) : shown ? nearOf(shown, view.links) : null, isBright = (id: string) => !bright || bright.has(id), isLit = (id: string) => bright?.has(id) ?? false;

  /** Glides there, or stands there at once for whoever wants less movement. */
  function goTo(to: Camera) {
    cancelAnimationFrame(glide.current);
    if (calm) return setCamera(to);
    const from = now.current, began = performance.now();
    glide.current = requestAnimationFrame(function step(at) {
      const part = Math.min(1, Math.max(0, (at - began) / GLIDE)), soft = 1 - (1 - part) ** 3, between = (a: number, b: number) => a + (b - a) * soft;
      setCamera(part < 1 ? { zoom: between(from.zoom, to.zoom), x: between(from.x, to.x), y: between(from.y, to.y) } : to);
      if (part < 1) glide.current = requestAnimationFrame(step);
    });
  }
  useEffect(() => () => cancelAnimationFrame(glide.current), []);
  // The names of code stand too close together to be read from afar.
  const goes = shine ? shine.goes : !way && view.things.some(({ id, code }) => id === shown && code), aim = goes && bright ? [...bright].filter((id) => places.has(id)) : [], key = aim.join("\n"), aimed = useRef(false);
  useEffect(() => {
    if (aim.length === 0) { if (aimed.current) goTo(WHOLE); aimed.current = false; return; }
    aimed.current = true;
    const all = aim.map(base), xs = all.map(({ x }) => x), ys = all.map(({ y }) => y), left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), low = Math.max(...ys);
    const next = Math.min(5, Math.max(1, Math.min((wide - 2 * PAD - 60) / Math.max(1, right - left), (high - 2 * PAD - 40) / Math.max(1, low - top))));
    goTo({ zoom: next, x: -((left + right) / 2 - wide / 2) * next, y: -((top + low) / 2 - high / 2) * next - ABOVE });
  }, [key, wide, high, places]);

  const step = (from: string, to: string) => way?.some((id, at) => at > 0 && ((way[at - 1] === from && id === to) || (way[at - 1] === to && id === from))) ?? false;
  const lines = view.links.map(({ from, to }) => {
    const one = shine?.lines, lit = way ? step(from, to) : one === undefined || one === "open" ? shown !== null && (from === shown || to === shown) : one === "between" ? isLit(from) && isLit(to) : one !== "none" && ((one.from === from && one.to === to) || (one.from === to && one.to === from));
    return { from, to, a: spot(from), b: spot(to), lit };
  });
  // One relation is read from its beginning, whichever way the picture has it.
  const read = shine && typeof shine.lines === "object" && places.has(shine.lines.from) && places.has(shine.lines.to) ? shine.lines : null;
  const paths = !shine || (!shine.arrows && shine.passes === undefined) ? [] : read ? [{ a: spot(read.from), b: spot(read.to) }] : lines.filter(({ lit }) => lit);
  const most = Math.max(1, ...view.things.map(({ links }) => links));
  const dots = view.things.map((thing) => ({ ...thing, name: shortName(thing), ...spot(thing.id), size: (4 + 9 * Math.sqrt(thing.links / most)) * (wide < 500 ? 0.8 : 1) }));
  const codes = new Set(view.things.filter(({ code }) => code).map(({ id }) => id)), listed = new Set(bright ? [] : view.things.slice(0, MOST_LISTED).map(({ id }) => id));
  const rank = ({ id }: { id: string }) => id === over ? 0 : id === shown ? 1 : isLit(id) || listed.has(id) ? 2 : 3, named = (id: string) => way || shine ? isLit(id) || listed.has(id) : listed.has(id);
  const names = namesThatFit([...dots].sort((a, b) => rank(a) - rank(b)).filter((one) => isBright(one.id) || one.id === over).map((one) => ({ ...one, must: rank(one) < 2 ? "any" as const : named(one.id) ? "dots" as const : undefined })), dots.filter(({ id }) => isBright(id)), wide, high, [{ left: wide - 8 - room.wide, right: wide, top: high - 8 - room.high, bottom: high }]);
  const to = (wish: number) => { const next = Math.min(CLOSEST, Math.max(1, wish)); cancelAnimationFrame(glide.current); setCamera(next === 1 ? WHOLE : { zoom: next, x: camera.x * (next / zoom), y: camera.y * (next / zoom) }); };
  const move = (event: PointerEvent) => {
    const hold = held.current;
    if (!hold) return;
    const x = event.clientX - hold.x, y = event.clientY - hold.y;
    if (Math.abs(x) + Math.abs(y) > 4) hold.moved = true;
    if (zoom > 1) { cancelAnimationFrame(glide.current); setCamera({ zoom, x: hold.from.x + x, y: hold.from.y + y }); }
  };
  /** The nearest dot within reach of a finger. */
  const press = (event: PointerEvent) => {
    const hold = held.current;
    held.current = null;
    if (!hold || hold.moved) return;
    const box = frame.current!.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
    const found = dots.map((one) => ({ id: one.id, far: Math.hypot(one.x - x, one.y - y) - one.size })).sort((a, b) => a.far - b.far)[0];
    onOpen(found && found.far < 16 ? found.id : null);
  };
  return (
    <div className={cn("relative overflow-hidden rounded-card border border-line bg-surface", className)}>
      <div ref={frame} className="absolute inset-0">
        <svg role="img" aria-label={t("picture", { count: view.things.length })} width={wide} height={high} className={cn("block select-none", zoom > 1 && "cursor-grab touch-none")}
          onPointerDown={(event) => { held.current = { x: event.clientX, y: event.clientY, from: camera, moved: false }; }} onPointerMove={move} onPointerUp={press} onPointerLeave={() => { held.current = null; setOver(null); }}>
          {lines.map(({ from, to: end, a, b, lit }, at) => <line key={`${from} ${end} ${at}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={lit ? 2 : 1} className={lit ? "stroke-primary" : "stroke-line-strong"} opacity={lit ? 1 : bright ? 0.2 : 0.55} />)}
          {dots.map(({ id, type, code, x, y, size, datasetCount }) => { const marked = id === shown || id === way?.at(-1); return <Mark key={id} types={types} type={type} code={code?.kind} x={x} y={y} size={size} opacity={isBright(id) ? 1 : 0.25} strokeWidth={marked ? 3 : datasetCount > 1 ? 2 : 1} className={cn("cursor-pointer", marked || datasetCount > 1 ? "stroke-foreground" : "stroke-surface")} onPointerEnter={() => setOver(id)} onPointerLeave={() => setOver(null)} />; })}
          {paths.length > 0 && <Along paths={paths} arrows={shine?.arrows} passes={shine?.passes} />}
          {names.map(({ id, x, y, name }) => <text key={id} x={x} y={y} textAnchor="middle" strokeWidth="4" paintOrder="stroke" className={cn("pointer-events-none fill-foreground stroke-surface text-caption", (id === shown || id === over) && "font-semibold", codes.has(id) && "font-code")}>{name}</text>)}
        </svg>
      </div>
      <div ref={buttons} className="absolute bottom-2 right-2 flex gap-1">
        {zoom > 1 && <Button onClick={() => goTo(WHOLE)}>{t("all")}</Button>}
        <Button size="icon" aria-label={t("smaller")} disabled={zoom <= 1} onClick={() => to(zoom / 1.6)}><Minus aria-hidden className="size-4" /></Button>
        <Button size="icon" aria-label={t("larger")} disabled={zoom >= CLOSEST} onClick={() => to(zoom * 1.6)}><Plus aria-hidden className="size-4" /></Button>
      </div>
    </div>
  );
}
