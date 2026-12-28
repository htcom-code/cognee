import { Button, cn } from "@cognee-ui/core";
import { Minus, Plus } from "lucide-react";
import { useMemo, useRef, useState, type PointerEvent, type SVGProps } from "react";
import { useTranslations } from "use-intl";
import { namesThatFit, placeAll } from "./place";
import { useRoom } from "./room";
import { MOST_LISTED, type GraphView } from "./types";

const FILLS = ["fill-person", "fill-agent", "fill-system"], SHAPES = 3;
/** The nine types with the most things look different: three colours, each as a circle, a square and a diamond. The others are small quiet circles. */
const lookOf = (types: GraphView["types"], type: string) => { const at = types.findIndex(({ name }) => name === type); return at >= 0 && at < FILLS.length * SHAPES ? { fill: FILLS[at % FILLS.length], shape: Math.floor(at / FILLS.length) } : { fill: "fill-line-strong", shape: 0 }; };

/** As large to the eye in each shape. */
function Mark({ types, type, x, y, size, className, ...rest }: { types: GraphView["types"]; type: string; x: number; y: number; size: number } & Omit<SVGProps<SVGPathElement>, "x" | "y" | "type">) {
  const { fill, shape } = lookOf(types, type), half = size * 0.89, far = size * 1.25;
  const path = shape === 0 ? `M${x - size} ${y}a${size} ${size} 0 1 0 ${2 * size} 0a${size} ${size} 0 1 0 ${-2 * size} 0z` : shape === 1 ? `M${x - half} ${y - half}h${2 * half}v${2 * half}h${-2 * half}z` : `M${x} ${y - far}L${x + far} ${y}L${x} ${y + far}L${x - far} ${y}z`;
  return <path d={path} className={cn(fill, className)} {...rest} />;
}

export const TypeDot = ({ types, type }: { types: GraphView["types"]; type: string }) => <svg aria-hidden viewBox="0 0 14 14" className="size-3.5 shrink-0"><Mark types={types} type={type} x={7} y={7} size={5} /></svg>;

interface GraphPictureProps { view: GraphView; types: GraphView["types"]; open: string | null; onOpen: (id: string | null) => void; /** The things on a way, in turn. It lights up in place of what the open one is connected with. */ way?: string[]; className?: string }

/** The things as dots and their connections as lines. Everything in it can be reached in the lists beside it too. */
export function GraphPicture({ view, types, open, onOpen, way, className }: GraphPictureProps) {
  const t = useTranslations("graph"), frame = useRef<HTMLDivElement>(null), buttons = useRef<HTMLDivElement>(null);
  const { wide, high } = useRoom(frame, { wide: 800, high: 560 }), room = useRoom(buttons, { wide: 92, high: 44 });
  const [zoom, setZoom] = useState(1), [shift, setShift] = useState({ x: 0, y: 0 }), [over, setOver] = useState<string | null>(null);
  const held = useRef<{ x: number; y: number; from: { x: number; y: number }; moved: boolean } | null>(null);
  const places = useMemo(() => placeAll(view.things.map(({ id }) => id), view.links), [view]);
  const pad = 44;
  const spot = (id: string) => { const { x, y } = places.get(id)!; return { x: wide / 2 + (pad + x * (wide - 2 * pad) - wide / 2) * zoom + shift.x, y: high / 2 + (pad + y * (high - 2 * pad - 24) - high / 2) * zoom + shift.y }; };
  const shown = open !== null && places.has(open) ? open : null, near = new Set(way ?? (shown ? [shown, ...view.links.flatMap(({ from, to }) => from === shown ? [to] : to === shown ? [from] : [])] : []));
  const next = new Set(way?.slice(1).flatMap((id, at) => [`${way[at]} ${id}`, `${id} ${way[at]}`]));
  const most = Math.max(1, ...view.things.map(({ links }) => links));
  const dots = view.things.map((thing) => ({ ...thing, ...spot(thing.id), size: (4 + 9 * Math.sqrt(thing.links / most)) * (wide < 500 ? 0.8 : 1) }));
  const listed = new Set(shown ? [] : view.things.slice(0, MOST_LISTED).map(({ id }) => id));
  const rank = ({ id }: { id: string }) => id === over ? 0 : id === shown ? 1 : near.has(id) || listed.has(id) ? 2 : 3, named = (id: string) => way ? near.has(id) : listed.has(id);
  const names = namesThatFit([...dots].sort((a, b) => rank(a) - rank(b)).filter((one) => !shown || near.has(one.id) || one.id === over).map((one) => ({ ...one, must: rank(one) < 2 ? "any" as const : named(one.id) ? "dots" as const : undefined })), dots.filter(({ id }) => !shown || near.has(id)), wide, high, [{ left: wide - 8 - room.wide, right: wide, top: high - 8 - room.high, bottom: high }]);
  const to = (next: number) => { const now = Math.min(6, Math.max(1, next)); setZoom(now); setShift(now === 1 ? { x: 0, y: 0 } : { x: shift.x * (now / zoom), y: shift.y * (now / zoom) }); };
  const move = (event: PointerEvent) => {
    const hold = held.current;
    if (!hold) return;
    const x = event.clientX - hold.x, y = event.clientY - hold.y;
    if (Math.abs(x) + Math.abs(y) > 4) hold.moved = true;
    if (zoom > 1) setShift({ x: hold.from.x + x, y: hold.from.y + y });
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
          onPointerDown={(event) => { held.current = { x: event.clientX, y: event.clientY, from: shift, moved: false }; }} onPointerMove={move} onPointerUp={press} onPointerLeave={() => { held.current = null; setOver(null); }}>
          {view.links.map(({ from, to: end }) => { const a = spot(from), b = spot(end), lit = way ? next.has(`${from} ${end}`) : shown !== null && (from === shown || end === shown); return <line key={`${from} ${end}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={lit ? 2 : 1} className={lit ? "stroke-primary" : "stroke-line-strong"} opacity={lit ? 1 : shown ? 0.2 : 0.55} />; })}
          {dots.map(({ id, type, x, y, size, datasetCount }) => { return <Mark key={id} types={types} type={type} x={x} y={y} size={size} opacity={!shown || near.has(id) ? 1 : 0.25} strokeWidth={id === shown || id === way?.at(-1) ? 3 : datasetCount > 1 ? 2 : 1} className={cn("cursor-pointer", id === shown || id === way?.at(-1) || datasetCount > 1 ? "stroke-foreground" : "stroke-surface")} onPointerEnter={() => setOver(id)} onPointerLeave={() => setOver(null)} />; })}
          {names.map(({ id, x, y, name }) => <text key={id} x={x} y={y} textAnchor="middle" strokeWidth="4" paintOrder="stroke" className={cn("pointer-events-none fill-foreground stroke-surface text-caption", (id === shown || id === over) && "font-semibold")}>{name}</text>)}
        </svg>
      </div>
      <div ref={buttons} className="absolute bottom-2 right-2 flex gap-1">
        {zoom > 1 && <Button onClick={() => to(1)}>{t("all")}</Button>}
        <Button size="icon" aria-label={t("smaller")} disabled={zoom === 1} onClick={() => to(zoom / 1.6)}><Minus aria-hidden className="size-4" /></Button>
        <Button size="icon" aria-label={t("larger")} disabled={zoom === 6} onClick={() => to(zoom * 1.6)}><Plus aria-hidden className="size-4" /></Button>
      </div>
    </div>
  );
}
