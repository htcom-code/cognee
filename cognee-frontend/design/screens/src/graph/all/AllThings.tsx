import { Button, Loading, Notice } from "@cognee-ui/core";
import { Route } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslations } from "use-intl";
import { GraphTrouble, ThingPanel, useThing, type GraphLayoutProps } from "../parts";
import type { GraphLook, GraphProblem, GraphView, PathStep } from "../types";
import { AskWhereTo, useWays, WayPanel } from "../way";
import { indexed, thingAt, type Graph } from "./data";
import { Filtered } from "./Filtered";
import { lightsOf } from "./lights";
import { GroupsFirst } from "./GroupsFirst";
import { OneMap } from "./OneMap";
import { Stage } from "./stage";
import { work } from "./work";

const LOOKS = { map: OneMap, groups: GroupsFirst, filter: Filtered };
/** What was read stays as long as these datasets are looked at. `counts`: what the graph said about itself then. */
export interface Kept { stage: Stage; counts: string }
export interface AllThingsProps extends GraphLayoutProps { look: Exclude<GraphLook, "most">; kept: RefObject<Kept | null> }

function useAll({ server, datasetIds, view, kept }: AllThingsProps) {
  const counts = `${view.thingCount} ${view.linkCount}`, latest = useRef(counts);
  latest.current = counts;
  const [has, setHas] = useState(() => kept.current?.counts === counts ? kept.current : null), [graph, setGraph] = useState<Graph | null>(null), [problem, setProblem] = useState<GraphProblem | null>(null), [turn, setTurn] = useState(0);
  useEffect(() => {
    if (has) return;
    let here = true, stop = () => {};
    void server.all(datasetIds).then((answer) => {
      if (!here) return;
      if (!answer.ok) return setProblem(answer.problem);
      const all = indexed(answer.value), then = latest.current;
      setGraph(all);
      stop = work(all, (laid) => { if (here) setHas(kept.current = { stage: new Stage(all, laid), counts: then }); });
    });
    return () => { here = false; stop(); };
    // The datasets are the same as long as this part stands.
  }, [server, turn]);
  return { stage: has?.stage ?? null, graph, problem, changed: has !== null && has.counts !== counts, again: () => { kept.current = null; setHas(null); setGraph(null); setProblem(null); setTurn(turn + 1); } };
}

/** All things of the graph, read once and drawn in the way that was chosen. This part and what it needs is loaded when somebody looks at all of it. */
export function AllThings(props: AllThingsProps) {
  const t = useTranslations("graph.whole"), { stage, graph, problem, changed, again } = useAll(props);
  if (problem) return <GraphTrouble problem={problem} retry={again} />;
  if (!stage) return <Loading>{graph ? t("laying", { count: graph.count }) : t("bringing")}</Loading>;
  return <>{changed && <Notice tone="info" action={<Button onClick={again}>{t("again")}</Button>}>{t("changed")}</Notice>}<Ready layout={props} stage={stage} look={props.look} /></>;
}

function Ready({ layout, stage, look }: { layout: GraphLayoutProps; stage: Stage; look: AllThingsProps["look"] }) {
  const g = useTranslations("graph"), { graph } = stage, { server, datasetIds, open, onOpen, to, onTo, shine = null, aside, back } = layout, [blind, setBlind] = useState(false), pressed = useRef<number | null>(null), Look = LOOKS[look];
  const types = useMemo(() => { const counts = graph.types.map(() => 0); for (const one of graph.type) counts[one]++; return graph.types.map((name, at) => ({ name, count: counts[at], code: graph.codes[at] ?? undefined })); }, [graph]);
  // Asked for here, so that another look does not ask again.
  const [asks, setAsks] = useState(false), [which, setWhich] = useState(0), asked = useWays(server, datasetIds, open, to), thing = useThing(server, datasetIds, open);
  useEffect(() => { setAsks(false); setWhich(0); }, [open, to]);
  const at = open === null ? null : graph.at.get(open) ?? null, steps: PathStep[] | undefined = to && asked.answer?.ok ? asked.answer.value[which] : undefined;
  const way = useMemo(() => steps?.flatMap(({ thing }) => graph.at.get(thing.id) ?? []), [steps, graph]);
  // Whoever opens something in a list is led there. Whoever pressed it in the picture is there already.
  useEffect(() => {
    if (way?.length) return stage.flyTo(stage.filled(stage.fitting(stage.around(way), 18)));
    if (at === null || pressed.current === at) { pressed.current = null; return; }
    stage.flyTo(stage.aroundOne(at));
  }, [at, way, stage]);
  const lights = useMemo(() => open === null && shine ? lightsOf(graph, shine) : null, [open, shine, graph]), shone = useRef(false);
  useEffect(() => {
    if (open !== null || (!shine && !shone.current)) { shone.current = false; return; }
    shone.current = shine !== null;
    if (!shine?.goes || !lights) stage.showAll();
    else if (lights.open !== null && shine.bright === "near") stage.flyTo(stage.aroundOne(lights.open));
    else stage.flyTo(stage.aboveButtons(lights.things, 18));
  }, [open, shine, lights, stage]);
  const view = useMemo<GraphView>(() => ({ ...layout.view, things: [...graph.order.subarray(0, 12)].map((one) => thingAt(graph, one)) }), [layout.view, graph]);
  const told = (action?: ReactNode) => open === null ? aside ?? null
    : asks ? <AskWhereTo {...layout} view={view} types={types} open={open} onTo={(id) => { setAsks(false); onTo(id); }} onBack={() => setAsks(false)} />
    : to ? <WayPanel types={types} asked={asked} which={which} onWhich={setWhich} onOpen={onOpen} onBack={() => onOpen(open)} onOther={() => setAsks(true)} />
    : <ThingPanel key={open} asked={thing} several={datasetIds.length > 1} types={types} back={back} onOpen={onOpen} action={<><Button onClick={() => setAsks(true)}><Route aria-hidden className="size-4" />{g("path.from")}</Button>{action}</>} />;
  return <Look layout={layout} stage={stage} types={types} open={at} way={way} lights={lights} blind={blind} onBlind={() => setBlind(true)} told={told} onPressed={(one) => { pressed.current = one; onOpen(one === null ? null : graph.ids[one]); }} />;
}
