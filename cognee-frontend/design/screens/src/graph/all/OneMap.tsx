import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslations } from "use-intl";
import { cn } from "@cognee-ui/core";
import { Beside, Find, ThingList, TypeButtons, type InsideProps } from "./parts";
import { inksOf, Picture, useDress, useMoved } from "./Picture";
import { QUIET, HOLLOW } from "../look";
import { statesOf, type Stage } from "./stage";

/** All things on one map. One finds the way by the overview in the corner, and the list tells what is in sight. */
export function OneMap({ layout, stage, types, open, way, lights, onPressed, blind, onBlind, told }: InsideProps) {
  const t = useTranslations("graph.whole"), [type, setType] = useState<number | null>(null), { graph } = stage;
  useEffect(() => { const { states, lit } = statesOf(graph, { open, way, lights, type }); stage.mark(states, lit); }, [stage, graph, open, way, lights, type]);
  useEffect(() => { stage.shown.fill(1); }, [stage]);
  return (
    <Beside blind={blind} layout={layout} picture={<Picture stage={stage} label={t("picture", { count: graph.count })} open={open} lights={lights} shine={layout.shine ?? null} onPress={onPressed} onBlind={onBlind}><Overview stage={stage} /></Picture>}>
      {told() ?? <Find graph={graph} types={types} onOpen={layout.onOpen}><TypeButtons types={types} on={(at) => type === at} onType={(at) => setType(type === at ? null : at)} /><InSight stage={stage} types={types} type={type} blind={blind} onOpen={layout.onOpen} /></Find>}
    </Beside>
  );
}

const LISTED = 12;
/** Goes along with the picture, so that a list says the same as what one looks at. */
function InSight({ stage, types, type, blind, onOpen }: { stage: Stage; types: InsideProps["types"]; type: number | null; blind: boolean; onOpen: (id: string) => void }) {
  const t = useTranslations("graph.whole"), [all, setAll] = useState<{ count: number; first: number[] }>({ count: 0, first: [] }), { graph, laid } = stage, wanted = type;
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      later = undefined;
      const a = stage.toGraph(0, 0), b = stage.toGraph(stage.wide, stage.high), first: number[] = [];
      let count = 0;
      for (const one of graph.order) if ((wanted === null || graph.type[one] === wanted) && (blind || !stage.wide || (laid.x[one] >= a.x && laid.x[one] <= b.x && laid.y[one] >= a.y && laid.y[one] <= b.y))) { count++; if (first.length < LISTED) first.push(one); }
      setAll({ count, first });
    };
    look();
    const stop = stage.on(() => { later ??= setTimeout(look, 250); });
    return () => { stop(); clearTimeout(later); };
  }, [stage, graph, laid, wanted, blind]);
  const everything = all.count === (wanted === null ? graph.count : types[wanted].count);
  return <section aria-label={t(everything ? "mostHere" : "inSight")} className="grid gap-2"><h2 className="text-control font-semibold">{t(everything ? "mostHere" : "inSight")} {!everything && <span className="font-normal text-muted">{all.count.toLocaleString()}</span>}</h2>{all.count === 0 ? <p className="text-control text-muted">{t("emptySight")}</p> : <ThingList graph={graph} types={types} all={all.first} onOpen={onOpen} />}</section>;
}

/** The whole in the corner and where one is in it. Pressing or dragging there goes there. */
function Overview({ stage }: { stage: Stage }) {
  useMoved(stage);
  const dress = useDress(), board = useRef<HTMLCanvasElement>(null), small = stage.wide < 500, wide = small ? 96 : 168, box = useMemo(() => stage.whole(), [stage]);
  const scale = Math.min((wide - 12) / (box.right - box.left), (wide * 0.72 - 12) / (box.bottom - box.top)), high = Math.ceil((box.bottom - box.top) * scale + 12), left = (wide - (box.right - box.left) * scale) / 2;
  useEffect(() => {
    const later = setTimeout(() => {
      const canvas = board.current, brush = canvas?.getContext("2d");
      // Gone already where the browser cannot draw the map itself.
      if (!canvas || !brush) return;
      const inks = inksOf(canvas), { x, y } = stage.laid, { type } = stage.graph;
      canvas.width = wide * 2; canvas.height = high * 2;
      brush.scale(2, 2);
      brush.globalAlpha = stage.graph.count > 3_000 ? 0.45 : 0.9;
      const dot = stage.graph.count > 3_000 ? 0.8 : 1.6;
      for (let one = 0; one < x.length; one++) { const { colour } = stage.graph.looks[type[one]]; brush.fillStyle = colour === HOLLOW ? inks.foreground : colour === QUIET ? inks.line : [inks.person, inks.agent, inks.system][colour]; brush.fillRect(left + (x[one] - box.left) * scale, 6 + (y[one] - box.top) * scale, dot, dot); }
    });
    return () => clearTimeout(later);
  }, [stage, dress, wide, high, left, scale, box]);
  const a = stage.toGraph(0, 0), b = stage.toGraph(stage.wide, stage.high), from = { x: Math.max(1, left + (a.x - box.left) * scale), y: Math.max(1, 6 + (a.y - box.top) * scale) }, to = { x: Math.min(wide - 1, left + (b.x - box.left) * scale), y: Math.min(high - 1, 6 + (b.y - box.top) * scale) };
  // With most of it in sight it would tell little and only cover things.
  const part = (from: number, to: number, first: number, last: number) => Math.max(0, Math.min(to, last) - Math.max(from, first)) / Math.max(1e-6, last - first), needed = part(a.x, b.x, box.left, box.right) * part(a.y, b.y, box.top, box.bottom) < 0.6;
  useEffect(() => { stage.covered.set("overview", needed ? [[0, wide + 12, stage.high - high - 12, stage.high]] : []); });
  useEffect(() => () => { stage.covered.delete("overview"); }, [stage]);
  const go = (event: PointerEvent<HTMLDivElement>, fly: boolean) => { const at = event.currentTarget.getBoundingClientRect(), camera = { zoom: Math.max(stage.camera.zoom, stage.farthest * 2.4), x: (event.clientX - at.left - left) / scale + box.left, y: (event.clientY - at.top - 6) / scale + box.top }; if (fly) stage.flyTo(camera); else { stage.stop(); const now = stage.toScreen(camera.x, camera.y); stage.shift(stage.wide / 2 - now.x, stage.high / 2 - now.y); } };
  return (
    <div data-own aria-hidden className={cn("absolute bottom-2 left-2 cursor-pointer touch-none overflow-hidden rounded-control border border-line-strong bg-surface", !needed && "invisible")} style={{ width: wide, height: high }}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); go(event, true); }} onPointerMove={(event) => { if (event.buttons && (event.movementX || event.movementY)) go(event, false); }}>
      <canvas ref={board} className="absolute inset-0 size-full" />
      <svg className="absolute inset-0 size-full"><rect x={from.x} y={from.y} width={Math.max(6, to.x - from.x)} height={Math.max(6, to.y - from.y)} rx="3" className="fill-primary stroke-primary" fillOpacity="0.12" strokeWidth="1.5" /></svg>
    </div>
  );
}
