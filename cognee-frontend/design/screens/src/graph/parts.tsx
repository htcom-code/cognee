import { Badge, Button, cn, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { ArrowLeft, Database, FileText } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { TypeDot } from "./GraphPicture";
import { leadTo } from "./lead";
import { MOST_LISTED, type GraphAnswer, type GraphProblem, type GraphServer, type GraphView, type Thing, type ThingDetails } from "./types";

export interface GraphLayoutProps {
  /** One, or several that are shown as one graph. */
  datasetIds: string[];
  server: GraphServer;
  /** What is shown now, of one type or of all. */
  view: GraphView;
  /** Of the whole graph, whichever type is shown. They give the colours. */
  types: GraphView["types"];
  type: string | null;
  onType: (type: string | null) => void;
  /** Only what is in more than one of the datasets. */
  shared: boolean;
  onShared: (shared: boolean) => void;
  open: string | null;
  onOpen: (id: string | null) => void;
  /** The other end, when the way from the open one to it is shown. */
  to: string | null;
  onTo: (id: string) => void;
}

export function GraphTrouble({ problem, retry }: { problem: GraphProblem | null; retry?: () => void }) {
  const t = useTranslations("graph");
  return problem && <Notice tone="danger" action={retry && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${problem}`)}</Notice>;
}

const line = "flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-2 text-left hover:bg-sunken";

export function ThingLine({ thing, types, before, onOpen }: { thing: Thing; types: GraphView["types"]; /** What connects it with the open one. */ before?: string; onOpen: (id: string) => void }) {
  const t = useTranslations("graph");
  return (
    <li><button type="button" className={line} onClick={() => onOpen(thing.id)}><TypeDot types={types} type={thing.type} />
      <span className="min-w-0 flex-1">{before && <span className="block break-words text-caption text-muted">{before}</span>}<span className="block break-words text-control font-medium">{thing.name}</span></span>
      <span className="shrink-0 text-right text-caption text-muted">{thing.type}<span className="block">{t("links", { count: thing.links })}</span>{thing.datasetCount > 1 && <span className="block">{t("inDatasets", { count: thing.datasetCount })}</span>}</span></button></li>
  );
}

/** Looks in the whole graph, also for what the picture leaves out. Without a word the most connected are here. */
export function FindThing({ datasetIds, server, view, types, type, onType, onOpen }: GraphLayoutProps) {
  const t = useTranslations("graph"), [word, setWord] = useState(""), [found, setFound] = useState<Thing[] | null>(null), [problem, setProblem] = useState<GraphProblem | null>(null);
  const asked = useRef(0);
  async function look(next: string) {
    setWord(next);
    setProblem(null);
    const mine = ++asked.current;
    if (!next.trim()) return setFound(null);
    const answer = await server.find(datasetIds, next.trim());
    if (asked.current !== mine) return;
    if (answer.ok) setFound(answer.value); else setProblem(answer.problem);
  }
  const shown = found ?? view.things.slice(0, MOST_LISTED);
  return (
    <div className="grid content-start gap-4">
      <SearchInput aria-label={t("find")} placeholder={t("find")} value={word} onChange={(event) => void look(event.target.value)} />
      <GraphTrouble problem={problem} />
      {!found && <div role="group" aria-label={t("types")} className="flex flex-wrap gap-2">{types.slice(0, 8).map(({ name, count }) => <button key={name} type="button" aria-pressed={type === name} onClick={() => onType(type === name ? null : name)} className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border px-3 text-control xl:min-h-8", type === name ? "border-primary bg-selected text-on-selected" : "border-line bg-surface hover:bg-sunken")}><TypeDot types={types} type={name} />{name}<span className="text-muted">{count}</span></button>)}</div>}
      <section aria-label={found ? t("foundTitle") : t("mostLinked")} className="grid gap-2">
        <h2 className="text-control font-semibold">{found ? t("foundTitle") : t("mostLinked")}</h2>
        {shown.length === 0 ? <p className="text-control text-muted">{t("nothingFound", { word })}</p> : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{shown.map((thing) => <ThingLine key={thing.id} thing={thing} types={types} onOpen={onOpen} />)}</ul>}
      </section>
    </div>
  );
}

/** One thing: what it is, what it is connected with, and which documents say so. Without one nothing is asked. */
export function useThing(server: GraphServer, datasetIds: string[], id: string | null) {
  const { answer, retry, show } = useAnswer(() => id === null ? new Promise<GraphAnswer<ThingDetails>>(() => {}) : server.thing(datasetIds, id, null), `thing ${datasetIds} ${id}`);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<GraphProblem | null>(null);
  async function more() {
    if (id === null || !answer?.ok || busy) return;
    setBusy(true);
    const next = await server.thing(datasetIds, id, answer.value.connections.at(-1)?.thing.id ?? null);
    setBusy(false);
    if (next.ok) show({ ok: true, value: { ...next.value, connections: [...answer.value.connections, ...next.value.connections] } }); else setProblem(next.problem);
  }
  return { answer, retry, more, busy, problem };
}

export function ThingPanel({ asked, several, types, outside, action, onOpen }: { asked: ReturnType<typeof useThing>; /** More than one dataset is shown, so it is told what is from which. */ several: boolean; types: GraphView["types"]; /** It is not among those in the picture. */ outside?: boolean; /** What else can be done with it. */ action?: ReactNode; onOpen: (id: string | null) => void }) {
  const t = useTranslations("graph"), { answer, retry, more, busy, problem } = asked, title = useRef<HTMLHeadingElement>(null);
  const id = answer?.ok ? answer.value.thing.id : null;
  useEffect(() => { if (id) leadTo(title.current); }, [id]);
  return (
    <section aria-label={answer?.ok ? answer.value.thing.name : t("loading")} className="grid content-start gap-4">
      <Button variant="ghost" className="-ml-3 justify-self-start" onClick={() => onOpen(null)}><ArrowLeft aria-hidden className="size-4" />{t("back")}</Button>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <GraphTrouble problem={answer.problem} retry={answer.problem === "gone" ? undefined : retry} /> : <Told details={answer.value} several={several} types={types} outside={outside} action={action} titleRef={title} onOpen={onOpen} more={more} busy={busy} problem={problem} />}
    </section>
  );
}

function Told({ details, several, types, outside, action, titleRef, onOpen, more, busy, problem }: { details: ThingDetails; several: boolean; types: GraphView["types"]; outside?: boolean; action?: ReactNode; titleRef: RefObject<HTMLHeadingElement | null>; onOpen: (id: string) => void; more: () => void; busy: boolean; problem: GraphProblem | null }) {
  const t = useTranslations("graph"), { Link } = useApp(), { thing, note, connections, hasMore, documents, datasets } = details;
  return (
    <>
      <div><h2 ref={titleRef} tabIndex={-1} className="break-words text-heading outline-none">{thing.name}</h2><p className="mt-1"><Badge><TypeDot types={types} type={thing.type} />{thing.type}</Badge></p>{note && <p className="mt-2 break-words text-body">{note}</p>}{several && <p className="mt-2 flex flex-wrap gap-1.5">{datasets.map(({ id, name }) => <Badge key={id}><Database aria-hidden className="size-3" />{name}</Badge>)}</p>}</div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
      {outside && <p className="text-caption text-muted">{t("outside")}</p>}
      <section aria-label={t("connections")} className="grid gap-2">
        <h3 className="text-control font-semibold">{t("connections")} <span className="font-normal text-muted">{thing.links}</span></h3>
        {connections.length === 0 ? <p className="text-control text-muted">{t("noConnections")}</p>
          : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{connections.map(({ thing: other, label, outward }) => <ThingLine key={`${label} ${other.id} ${outward}`} thing={other} types={types} before={t(outward ? "outward" : "inward", { label })} onOpen={onOpen} />)}</ul>}
        <GraphTrouble problem={problem} />
        {hasMore && <Button className="justify-self-center" busy={busy} onClick={more}>{t("more")}</Button>}
      </section>
      <section aria-label={t("documents")} className="grid gap-1">
        <h3 className="text-control font-semibold">{t("documents")}</h3>
        {documents.length === 0 ? <p className="text-control text-muted">{t("noDocuments")}</p> : <ul>{documents.map(({ id, name, dataset }) => <li key={id}><Link href={`/datasets/${dataset.id}/documents/${id}`} className="flex min-h-11 items-center gap-2 text-control underline underline-offset-4 xl:min-h-8"><FileText aria-hidden className="size-4 shrink-0 text-muted" /><span className="min-w-0 break-words">{name}{several && <span className="text-muted"> · {dataset.name}</span>}</span></Link></li>)}</ul>}
      </section>
    </>
  );
}
