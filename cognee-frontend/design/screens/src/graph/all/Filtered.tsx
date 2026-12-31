import { Button, Select } from "@cognee-ui/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { stepsFrom, type Graph } from "./data";
import { Beside, Find, ThingList, TypeButtons, type InsideProps } from "./parts";
import { Picture } from "./Picture";
import { statesOf } from "./stage";

const LEAST = [1, 2, 3, 5, 10, 20, 50, 100], STEPS = [1, 2, 3];
interface Wish { types: ReadonlySet<number>; least: number; sets: ReadonlySet<number>; /** Only what is so near to the open one. */ steps: number | null }
const ANY: Wish = { types: new Set(), least: 0, sets: new Set(), steps: null };

function keep(graph: Graph, { types, least, sets, steps }: Wish, open: number | null, far: Uint8Array | null, shared: boolean, code: boolean): { kept: Uint8Array; count: number } | null {
  if (!types.size && !least && !sets.size && !shared && !code && (steps === null || !far)) return null;
  const kept = new Uint8Array(graph.count);
  let count = 0;
  for (let one = 0; one < graph.count; one++) if (one === open || ((!types.size || types.has(graph.type[one])) && graph.links[one] >= least && (!sets.size || graph.datasets[one].some((set) => sets.has(set))) && (!shared || graph.datasets[one].length > 1) && (!code || graph.codes[graph.type[one]] !== null) && (steps === null || !far || far[one] <= steps))) { kept[one] = 1; count++; }
  return { kept, count };
}

/** All things on one map, and beside it what takes away the ones nobody asked for. The rest stays where it was. */
export function Filtered({ layout, stage, types, open, way, lights, onPressed, blind, onBlind, told }: InsideProps) {
  const t = useTranslations("graph.whole"), { graph } = stage, code = layout.code ?? false, [wish, setWish] = useState<Wish>(ANY), far = useMemo(() => open === null ? null : stepsFrom(graph, open, 3), [graph, open]);
  const found = useMemo(() => keep(graph, wish, open, far, layout.shared, code), [graph, wish, open, far, layout.shared, code]);
  useEffect(() => { stage.shown.fill(1); }, [stage]);
  useEffect(() => { const { states, lit } = statesOf(graph, { open, way, lights, kept: found?.kept }); stage.mark(states, lit); }, [stage, graph, open, way, lights, found]);
  // What is left is brought into sight, at the place it always has.
  const look = (rest: ReturnType<typeof keep>) => { if (!rest) stage.showAll(); else if (rest.count) { const all: number[] = []; rest.kept.forEach((one, at) => { if (one) all.push(at); }); stage.flyTo(stage.fitting(stage.around(all))); } };
  const change = (next: Partial<Wish>) => { const now = { ...wish, ...next }; setWish(now); look(keep(graph, now, open, far, layout.shared, code)); };
  const all = () => { setWish(ANY); layout.onShared(false); layout.onCode?.(false); stage.showAll(); };
  // The buttons for these stand elsewhere: above, and with the count of code. A type that is not offered any more is not wanted either.
  const before = useRef({ shared: layout.shared, code });
  useEffect(() => {
    if (before.current.shared === layout.shared && before.current.code === code) return;
    const turned = before.current.code !== code, rest = turned ? { ...wish, types: ANY.types } : wish;
    before.current = { shared: layout.shared, code };
    if (turned) setWish(rest);
    // While something else lights up the picture stays with that.
    if (!lights) look(keep(graph, rest, open, far, layout.shared, code));
  }, [layout.shared, code]);
  const turn = <Value,>(all: ReadonlySet<Value>, one: Value) => { const next = new Set(all); if (!next.delete(one)) next.add(one); return next; };
  const least = useMemo(() => LEAST.map((links) => ({ links, count: graph.links.reduce((sum, one) => sum + (one >= links ? 1 : 0), 0) })).filter(({ count }, at, all) => count > 0 && (!at || count < all[at - 1].count)), [graph]);
  const first = useMemo(() => { const all: number[] = []; for (const one of graph.order) { if (!found || found.kept[one]) all.push(one); if (all.length === 12) break; } return all; }, [graph, found]);
  const around = far && <div className="grid w-full gap-1.5"><p className="text-control font-semibold">{t("around")}</p><div role="group" aria-label={t("around")} className="flex flex-wrap gap-2">{STEPS.map((steps) => <Button key={steps} aria-pressed={wish.steps === steps} variant={wish.steps === steps ? "primary" : undefined} onClick={() => change({ steps: wish.steps === steps ? null : steps })}>{t("steps", { count: steps })} <span className="font-normal">{far.reduce((sum, one) => sum + (one <= steps ? 1 : 0), 0).toLocaleString()}</span></Button>)}</div></div>;
  return (
    <Beside blind={blind} layout={layout} picture={<Picture stage={stage} label={t("picture", { count: found?.count ?? graph.count })} open={open} lights={lights} shine={layout.shine ?? null} onPress={onPressed} onBlind={onBlind} />}>
      {!layout.aside && <div role="status" className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 text-control xl:min-h-9"><span className="font-semibold">{found ? t("keptOf", { count: found.count, all: graph.count }) : t("keptAll", { count: graph.count })}</span>{found && <Button onClick={all}>{t("clear")}</Button>}</div>}
      {told(around) ?? <Find graph={graph} types={types} onOpen={layout.onOpen}>
        <TypeButtons types={types} code={code} on={(at) => wish.types.has(at)} onType={(at) => change({ types: turn(wish.types, at) })} />
        <div className="flex flex-wrap items-center gap-2 text-control"><span>{t("connected")}</span><Select aria-label={t("connected")} value={String(wish.least)} onChange={(links) => change({ least: Number(links) })} options={[{ value: "0", label: t("anyLinks") }, ...least.map(({ links, count }) => ({ value: String(links), label: t("atLeast", { links, count }) }))]} /></div>
        {graph.sets.length > 1 && <div role="group" aria-label={t("datasets")} className="flex flex-wrap gap-2">{graph.sets.map(({ id, name }, at) => <Button key={id} aria-pressed={wish.sets.has(at)} variant={wish.sets.has(at) ? "primary" : undefined} onClick={() => change({ sets: turn(wish.sets, at) })}>{name}</Button>)}</div>}
        <section aria-label={t(found ? "kept" : "mostHere")} className="grid gap-2"><h2 className="text-control font-semibold">{t(found ? "kept" : "mostHere")}</h2>{first.length === 0 ? <p className="text-control text-muted">{t("nothingKept")}</p> : <ThingList graph={graph} types={types} all={first} onOpen={layout.onOpen} />}</section>
      </Find>}
    </Beside>
  );
}
