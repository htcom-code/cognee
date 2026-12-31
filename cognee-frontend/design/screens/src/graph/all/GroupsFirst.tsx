import { Button, cn } from "@cognee-ui/core";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { Beside, Find, ThingList, type InsideProps } from "./parts";
import { leadTo } from "../lead";
import { useTypeName } from "../parts";
import type { CodeKind } from "../types";
import { Picture, useMoved } from "./Picture";
import { statesOf, type Stage } from "./stage";

interface Told { /** The most connected things in it. They are its name, since nobody gave it one. */ names: string[]; members: number[]; kinds: { name: string; code?: CodeKind }[]; near: { group: number; count: number }[] }

function tellGroups({ graph, laid }: Stage): Told[] {
  const all = laid.groups.map((): Told => ({ names: [], members: [], kinds: [], near: [] })), kinds = laid.groups.map(() => new Map<number, number>()), between = laid.groups.map(() => new Map<number, number>());
  for (const one of graph.order) { const at = laid.group[one]; all[at].members.push(one); if (all[at].names.length < 2) all[at].names.push(graph.short[one]); kinds[at].set(graph.type[one], (kinds[at].get(graph.type[one]) ?? 0) + 1); }
  for (let at = 0; at < graph.pairs.length; at += 2) { const a = laid.group[graph.pairs[at]], b = laid.group[graph.pairs[at + 1]]; if (a !== b) { between[a].set(b, (between[a].get(b) ?? 0) + 1); between[b].set(a, (between[b].get(a) ?? 0) + 1); } }
  all.forEach((one, at) => { one.kinds = [...kinds[at]].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([kind]) => ({ name: graph.types[kind], code: graph.codes[kind] ?? undefined })); one.near = [...between[at]].sort((a, b) => b[1] - a[1]).map(([group, count]) => ({ group, count })); });
  return all;
}

/** How far a group has opened: closed while it is small in the picture or all of them are in sight, open when it fills most of it. A way opens every group it goes through. */
function openness(stage: Stage, chosen: number | null, through: ReadonlySet<number>) {
  const least = Math.min(stage.wide, stage.high) || 1, { groups } = stage.laid, first = groups.length > 1 ? stage.fitting(stage.whole()).zoom : 0;
  groups.forEach(({ r }, at) => { const from = Math.max(0.6, (2 * r * first) / least + 0.05), part = Math.min(1, Math.max(0, ((2 * r * stage.camera.zoom) / least - from) / 0.3)); stage.shown[at] = through.size ? +through.has(at) : at === chosen ? 1 : chosen !== null ? 0 : part * part * (3 - 2 * part); });
}

/** First a few groups of what belongs together. One of them opens when it is pressed or when one comes near, and the others stay closed around it. */
export function GroupsFirst({ layout, stage, types, open, way, lights, onPressed, blind, onBlind, told }: InsideProps) {
  const t = useTranslations("graph.whole"), { graph, laid } = stage, groups = useMemo(() => tellGroups(stage), [stage]), [chosen, setChosen] = useState<number | null>(open === null ? null : laid.group[open]), through = useMemo(() => new Set((way ?? lights?.things)?.map((one) => laid.group[one])), [way, lights, laid]), latest = useRef({ chosen, through });
  latest.current = { chosen, through };
  // Before each picture, so that dots and discs never tell two things.
  useEffect(() => { const look = () => openness(stage, latest.current.chosen, latest.current.through); look(); return stage.on(look); }, [stage]);
  useEffect(() => { stage.ask(); }, [stage, chosen, through]);
  useEffect(() => { const { states, lit } = statesOf(graph, { open, way, lights }); stage.mark(states, lit); }, [stage, graph, open, way, lights]);
  useEffect(() => { if (open !== null) setChosen(laid.group[open]); }, [open, laid]);
  const nameOf = (at: number) => laid.groups[at].loose ? t("loose") : groups[at].names.join(", ");
  const enter = (at: number | null) => { setChosen(at); if (at === null) return stage.showAll(); const { x, y, r } = laid.groups[at]; stage.flyTo(stage.fitting({ left: x - r, right: x + r, top: y - r, bottom: y + r })); };
  const groupAt = ({ x, y }: { x: number; y: number }) => { const spot = stage.toGraph(x, y), at = laid.groups.findIndex((one) => Math.hypot(one.x - spot.x, one.y - spot.y) < one.r); return at >= 0 && stage.shown[at] < 0.5 ? at : null; };
  const press = (one: number | null, at: { x: number; y: number }) => {
    if (one !== null) return onPressed(one);
    const group = at.x < 0 ? null : groupAt(at);
    if (layout.open !== null) onPressed(null); else if (group === null && at.x < 0) enter(null);
    if (group !== null) enter(group);
  };
  return (
    <Beside blind={blind} layout={layout} picture={<Picture stage={stage} label={t("picture", { count: graph.count })} open={open} lights={lights} shine={layout.shine ?? null} onPress={press} onBlind={onBlind} discs pressable={(at) => groupAt(at) !== null} under={<Discs stage={stage} groups={groups} nameOf={nameOf} chosen={chosen} />} />}>
      {told() ?? <Find graph={graph} types={types} onOpen={layout.onOpen}>{chosen === null
        ? <section aria-label={t("groups")} className="grid gap-2"><h2 className="text-control font-semibold">{t("groups")} <span className="font-normal text-muted">{groups.length}</span></h2><p className="text-caption text-muted">{t("groupsNote")}</p><GroupList all={laid.groups.map((_, at) => ({ group: at, count: groups[at].members.length }))} said="things" groups={groups} nameOf={nameOf} onOpen={enter} /></section>
        : <Inside key={chosen} stage={stage} types={types} told={groups[chosen]} name={nameOf(chosen)} groups={groups} nameOf={nameOf} onGroup={enter} onOpen={layout.onOpen} />}</Find>}
    </Beside>
  );
}

function useKinds() { const nameOf = useTypeName(); return ({ kinds }: Told) => kinds.map(({ name, code }) => nameOf(name, code)).join(", "); }

function GroupList({ all, said, groups, nameOf, onOpen }: { all: { group: number; count: number }[]; said: "things" | "between"; groups: Told[]; nameOf: (at: number) => string; onOpen: (at: number) => void }) {
  const t = useTranslations("graph.whole"), kindsOf = useKinds();
  return <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{all.map(({ group, count }) => <li key={group}><button type="button" onClick={() => onOpen(group)} className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-2 text-left hover:bg-sunken"><span className="min-w-0 flex-1"><span className="block break-words text-control font-medium">{nameOf(group)}</span><span className="block text-caption text-muted">{t(said, { count })} · {kindsOf(groups[group])}</span></span><ChevronRight aria-hidden className="size-4 shrink-0 text-muted" /></button></li>)}</ul>;
}

const STEP = 12;
function Inside({ stage, types, told, name, groups, nameOf, onGroup, onOpen }: { stage: Stage; types: InsideProps["types"]; told: Told; name: string; groups: Told[]; nameOf: (at: number) => string; onGroup: (at: number | null) => void; onOpen: (id: string) => void }) {
  const t = useTranslations("graph.whole"), kindsOf = useKinds(), [many, setMany] = useState(STEP), title = useRef<HTMLHeadingElement>(null);
  // Whoever pressed a line of the list that is gone now goes on here.
  useEffect(() => leadTo(title.current), []);
  return (
    <section aria-label={name} className="grid gap-4">
      <Button variant="ghost" className="-ml-3 justify-self-start" onClick={() => onGroup(null)}><ArrowLeft aria-hidden className="size-4" />{t("allGroups")}</Button>
      <div><h2 ref={title} tabIndex={-1} className="break-words text-heading outline-none">{name}</h2><p className="text-control text-muted">{t("things", { count: told.members.length })} · {kindsOf(told)}</p></div>
      <section aria-label={t("mostHere")} className="grid gap-2"><h3 className="text-control font-semibold">{t("mostHere")}</h3><ThingList graph={stage.graph} types={types} all={told.members.slice(0, many)} onOpen={onOpen} />{told.members.length > many && <Button className="justify-self-center" onClick={() => setMany(many + 4 * STEP)}>{t("more")}</Button>}</section>
      {told.near.length > 0 && <section aria-label={t("nearGroups")} className="grid gap-2"><h3 className="text-control font-semibold">{t("nearGroups")}</h3><GroupList all={told.near.slice(0, 6)} said="between" groups={groups} nameOf={nameOf} onOpen={onGroup} /></section>}
    </section>
  );
}

const cut = (name: string, most: number) => [...name].length > most ? `${[...name].slice(0, Math.max(1, most - 1)).join("")}…` : name;
/** A name on at most two lines, broken between words. */
function onLines(name: string, most: number): string[] {
  const lines = [""];
  for (const word of name.split(" ")) { const now = lines.at(-1)!; if (!now || now.length + word.length < most) lines[lines.length - 1] = now ? `${now} ${word}` : word; else lines.push(word); }
  return lines.length < 3 ? lines.map((line) => cut(line, most)) : [cut(lines[0], most), cut(lines.slice(1).join(" "), most)];
}
/** A small disc tells its name only when the whole of it fits: half a name is the name of something else. */
function Discs({ stage, groups, nameOf, chosen }: { stage: Stage; groups: Told[]; nameOf: (at: number) => string; chosen: number | null }) {
  useMoved(stage);
  const { laid, camera: { zoom }, shown } = stage, places = laid.groups.map(({ x, y, r }) => ({ ...stage.toScreen(x, y), r: r * zoom })), most = Math.max(1, ...groups.flatMap(({ near }) => near.map(({ count }) => count)));
  const quiet = stage.lit.size > 0, told = places.map(({ r }, at) => {
    const letters = Math.floor((1.8 * r) / (laid.groups[at].loose ? 12 : 7)), all = onLines(laid.groups[at].loose ? nameOf(at) : groups[at].names[0], letters);
    return shown[at] < 0.6 && r > 17 ? r > 40 || (r > 30 && all.length === 1 && !all[0].endsWith("…")) ? all : [] : null;
  });
  useEffect(() => { stage.covered.set("discs", places.flatMap(({ x, y }, at) => { const lines = told[at]; if (!lines) return []; const half = Math.max(16, ...lines.map((line) => line.length * (laid.groups[at].loose ? 6.5 : 3.8))), high = (lines.length + 1) * 8.5; return [[x - half, x + half, y - high, y + high] as [number, number, number, number]]; })); });
  useEffect(() => () => { stage.covered.delete("discs"); }, [stage]);
  return (
    <svg aria-hidden width="100%" height="100%" className="pointer-events-none absolute inset-0">
      {groups.flatMap(({ near }, a) => near.filter(({ group }) => group > a).map(({ group: b, count }) => <line key={`${a} ${b}`} x1={places[a].x} y1={places[a].y} x2={places[b].x} y2={places[b].y} strokeWidth={1 + 7 * Math.sqrt(count / most)} strokeLinecap="round" className="stroke-line-strong" opacity={0.3 * (1 - Math.max(shown[a], shown[b])) * (chosen === null ? 1 : 0.6)} />))}
      {places.map(({ x, y, r }, at) => {
        const shut = 1 - shown[at], lines = told[at];
        return (
          <g key={at}>
            <circle cx={x} cy={y} r={r} strokeWidth={at === chosen ? 2 : 1} strokeDasharray={laid.groups[at].loose ? "4 5" : undefined} className={cn("fill-surface", at === chosen ? "stroke-primary" : "stroke-line-strong")} fillOpacity={shut} strokeOpacity={at === chosen ? 0.7 : 0.35 + 0.65 * shut} />
            <circle cx={x} cy={y} r={r} className="fill-selected" fillOpacity={shut * (quiet ? 0.5 : 0.85)} />
            {lines && <text textAnchor="middle" opacity={quiet ? 0.7 : 1} className="fill-on-selected text-caption">
              {lines.map((line, nth) => <tspan key={nth} x={x} y={y + 5 + (nth - lines.length / 2) * 17} className="font-semibold">{line}</tspan>)}
              <tspan x={x} y={y + 5 + (lines.length / 2) * 17}>{groups[at].members.length.toLocaleString()}</tspan>
            </text>}
          </g>
        );
      })}
    </svg>
  );
}
