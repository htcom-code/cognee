import { Button, Input, Loading, Notice } from "@cognee-ui/core";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { GraphTrouble, ThingLine, type GraphLayoutProps } from "./parts";
import type { GraphProblem, GraphServer, GraphView, PathStep, Thing } from "./types";

const OFFERED = 6;

export function useWays(server: GraphServer, datasetIds: string[], from: string | null, to: string | null) {
  return useAnswer(async () => from !== null && to !== null ? server.path(datasetIds, from, to) : { ok: true as const, value: [] as PathStep[][] }, `ways ${datasetIds} ${from} ${to}`);
}

/** What lies on the way is in the picture too, although it is not among the most connected. */
export function withWay(view: GraphView, way: PathStep[]): GraphView {
  const known = new Set(view.things.map(({ id }) => id)), added = way.map(({ thing }) => thing).filter(({ id }) => !known.has(id));
  const pairs = way.slice(1).map(({ thing }, at) => ({ from: way[at].thing.id, to: thing.id }));
  const fresh = pairs.filter(({ from, to }) => !view.links.some((one) => (one.from === from && one.to === to) || (one.from === to && one.to === from)));
  return added.length + fresh.length === 0 ? view : { ...view, things: [...view.things, ...added], links: [...view.links, ...fresh] };
}

const Back = ({ onBack }: { onBack: () => void }) => { const t = useTranslations("graph.path"); return <Button variant="ghost" className="-ml-3 justify-self-start" onClick={onBack}><ArrowLeft aria-hidden className="size-4" />{t("back")}</Button>; };

/** Finds the other end by its name. Without a word the most connected are offered. */
export function AskWhereTo({ server, datasetIds, view, types, open, onTo, onBack }: GraphLayoutProps & { open: string; onBack: () => void }) {
  const t = useTranslations("graph"), [word, setWord] = useState(""), [found, setFound] = useState<Thing[] | null>(null), [problem, setProblem] = useState<GraphProblem | null>(null), asked = useRef(0);
  async function look(next: string) {
    setWord(next);
    setProblem(null);
    const mine = ++asked.current;
    if (!next.trim()) return setFound(null);
    const answer = await server.find(datasetIds, next.trim());
    if (asked.current !== mine) return;
    if (answer.ok) setFound(answer.value); else setProblem(answer.problem);
  }
  const shown = (found ?? view.things).filter(({ id }) => id !== open).slice(0, OFFERED);
  return (
    <section aria-label={t("path.ask")} className="grid content-start gap-4">
      <Back onBack={onBack} />
      <label className="grid gap-1.5 text-control font-semibold">{t("path.ask")}<Input type="search" autoComplete="off" autoFocus placeholder={t("find")} value={word} onChange={(event) => void look(event.target.value)} /></label>
      <GraphTrouble problem={problem} />
      {shown.length === 0 ? <p className="text-control text-muted">{t("nothingFound", { word })}</p> : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{shown.map((thing) => <ThingLine key={thing.id} thing={thing} types={types} onOpen={onTo} />)}</ul>}
    </section>
  );
}

/** The way step by step, and the other ways there are. */
export function WayPanel({ types, asked: { answer, retry }, which, onWhich, onOpen, onBack, onOther }: { types: GraphView["types"]; asked: ReturnType<typeof useWays>; which: number; onWhich: (at: number) => void; onOpen: (id: string) => void; onBack: () => void; onOther: () => void }) {
  const t = useTranslations("graph"), title = useRef<HTMLHeadingElement>(null), ways = answer?.ok ? answer.value : [], way = ways[which];
  // The list that was pressed is gone.
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  return (
    <section aria-label={t("path.title")} className="grid content-start gap-4">
      <Back onBack={onBack} />
      <h2 ref={title} tabIndex={-1} className="text-heading outline-none">{t("path.title")}</h2>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <GraphTrouble problem={answer.problem} retry={answer.problem === "gone" ? undefined : retry} /> : !way ? <Notice tone="info">{t("path.none")}</Notice> : (
        <>
          <p className="text-control text-muted">{t("path.long", { count: way.length - 1 })}</p>
          {ways.length > 1 && <div role="group" aria-label={t("path.others")} className="flex flex-wrap gap-2">{ways.map((_, at) => <Button key={at} aria-pressed={at === which} variant={at === which ? "primary" : undefined} onClick={() => onWhich(at)}>{t("path.nth", { at: at + 1 })}</Button>)}</div>}
          <ol className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{way.map(({ thing, label, outward }) => <ThingLine key={thing.id} thing={thing} types={types} before={label === null ? undefined : t(outward ? "outward" : "inward", { label })} onOpen={onOpen} />)}</ol>
        </>
      )}
      <Button className="justify-self-start" onClick={onOther}>{t("path.other")}</Button>
    </section>
  );
}
