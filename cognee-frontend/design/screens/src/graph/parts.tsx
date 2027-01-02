import { Badge, Button, cn, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { ArrowLeft, Database, FileCode, FileText } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { TypeDot } from "./GraphPicture";
import { leadTo } from "./lead";
import { shortName } from "./look";
import type { Shine } from "./shine";
import { CODE_TYPES, MOST_LISTED, type CodeKind, type GraphAnswer, type GraphProblem, type GraphServer, type GraphView, type Thing, type ThingDetails } from "./types";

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
  /** Only what comes from code. */
  code?: boolean;
  onCode?: (code: boolean) => void;
  /** Lights up in the picture while nothing is open. */
  shine?: Shine | null;
  /** Stands above whatever is beside the picture. */
  above?: ReactNode;
  /** Stands beside the picture in place of the list while nothing is open: the look around, or an answer. */
  aside?: ReactNode;
  /** On a phone it stands before the picture. */
  asideFirst?: boolean;
  /** Stands before the list. */
  lead?: ReactNode;
  /** Stands below the picture. */
  below?: ReactNode;
  /** Where one gets to from an open thing, when that is not the list. */
  back?: string;
}

/** The words for the types of code are ours. All other types are called as the server calls them. */
export function useTypeName(): (type: string, code?: CodeKind) => string {
  const t = useTranslations("graph.code.types");
  return (type, code) => { const known = code && CODE_TYPES.find((one) => one === type); return known ? t(known) : type; };
}

export function GraphTrouble({ problem, retry }: { problem: GraphProblem | null; retry?: () => void }) {
  const t = useTranslations("graph");
  return problem && <Notice tone="danger" action={retry && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${problem}`)}</Notice>;
}

const line = "flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-2 text-left hover:bg-sunken";

/** What stands below the short name of something in code: its file, or else its whole name. */
const placeOf = (thing: Thing) => { const { name, code } = thing; return code && (code.kind !== "file" && code.file ? code.file : shortName(thing) === name ? null : name); };

export function ThingLine({ thing, types, before, onOpen }: { thing: Thing; types: GraphView["types"]; /** What connects it with the open one. */ before?: string; onOpen: (id: string) => void }) {
  const t = useTranslations("graph"), nameOf = useTypeName(), code = thing.code?.kind, place = placeOf(thing);
  return (
    <li><button type="button" className={line} onClick={() => onOpen(thing.id)}><TypeDot types={types} type={thing.type} code={code} />
      <span className="min-w-0 flex-1">{before && <span className="block break-words text-caption text-muted">{before}</span>}<span className={cn("block break-words text-control font-medium", code && "font-code")}>{shortName(thing)}</span>{place && <span className="block break-all text-caption text-muted">{place}</span>}</span>
      <span className="shrink-0 text-right text-caption text-muted">{nameOf(thing.type, code)}<span className="block">{t("links", { count: thing.links })}</span>{thing.datasetCount > 1 && <span className="block">{t("inDatasets", { count: thing.datasetCount })}</span>}</span></button></li>
  );
}

/** The shapes of code are explained beside its count. They are to choose from where there is only code. Never both at once: two can have the same name. */
export const typesToOffer = (types: GraphView["types"], code: boolean, most = 8) => { const other = types.filter((one) => !one.code); return (code || !other.length ? types.filter((one) => one.code) : other).slice(0, most); };

/** Looks in the whole graph, also for what the picture leaves out. Without a word the most connected are here. */
export function FindThing({ datasetIds, server, view, types, type, onType, code = false, onOpen }: GraphLayoutProps) {
  const t = useTranslations("graph"), nameOf = useTypeName(), [word, setWord] = useState(""), [found, setFound] = useState<Thing[] | null>(null), [problem, setProblem] = useState<GraphProblem | null>(null);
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
  const shown = found ?? view.things.slice(0, MOST_LISTED), offered = typesToOffer(types, code);
  return (
    <div className="grid content-start gap-4">
      <SearchInput aria-label={t("find")} placeholder={t("find")} value={word} onChange={(event) => void look(event.target.value)} />
      <GraphTrouble problem={problem} />
      {!found && <div role="group" aria-label={t("types")} className="flex flex-wrap gap-2">{offered.map(({ name, count, code: kind }) => <button key={`${kind} ${name}`} type="button" aria-pressed={type === name} onClick={() => onType(type === name ? null : name)} className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border px-3 text-control xl:min-h-8", type === name ? "border-primary bg-selected text-on-selected" : "border-line bg-surface hover:bg-sunken")}><TypeDot types={types} type={name} code={kind} />{nameOf(name, kind)}<span className="text-muted">{count}</span></button>)}</div>}
      <section aria-label={found ? t("foundTitle") : t("mostLinked")} className="grid gap-2">
        <h2 className="text-control font-semibold">{found ? t("foundTitle") : t("mostLinked")}</h2>
        {shown.length === 0 ? <p role="status" className="text-control text-muted">{t("nothingFound", { word })}</p> : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{shown.map((thing) => <ThingLine key={thing.id} thing={thing} types={types} onOpen={onOpen} />)}</ul>}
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

export function ThingPanel({ asked, several, types, outside, action, back, onOpen }: { asked: ReturnType<typeof useThing>; /** More than one dataset is shown, so it is told what is from which. */ several: boolean; types: GraphView["types"]; /** It is not among those in the picture. */ outside?: boolean; /** What else can be done with it. */ action?: ReactNode; /** Where the way back leads, when that is not the list. */ back?: string; onOpen: (id: string | null) => void }) {
  const t = useTranslations("graph"), { answer, retry, more, busy, problem } = asked, title = useRef<HTMLHeadingElement>(null);
  const id = answer?.ok ? answer.value.thing.id : null;
  useEffect(() => { if (id) leadTo(title.current); }, [id]);
  return (
    <section aria-label={answer?.ok ? shortName(answer.value.thing) : t("loading")} className="grid content-start gap-4">
      <Button variant="ghost" className="-ml-3 justify-self-start" onClick={() => onOpen(null)}><ArrowLeft aria-hidden className="size-4" />{back ?? t("back")}</Button>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <GraphTrouble problem={answer.problem} retry={answer.problem === "gone" ? undefined : retry} /> : <Told details={answer.value} several={several} types={types} outside={outside} action={action} titleRef={title} onOpen={onOpen} more={more} busy={busy} problem={problem} />}
    </section>
  );
}

/** The whole name of something in code, and where it is written. */
function Place({ name, type, code }: { name: string; type: string; code: NonNullable<Thing["code"]> }) {
  const t = useTranslations("graph.code"), told: [string, string, boolean][] = [], { kind, file, line } = code;
  if (shortName({ name, type, code }) !== name) told.push([t("whole"), name, true]);
  if (file) told.push([t(kind === "outside" ? "named" : "place"), line === null ? file : t("line", { file, line }), false]);
  return told.length > 0 && <dl className="mt-2 grid text-control">{told.map(([what, value, letters]) => <Fragment key={what}><dt className="text-caption text-muted">{what}</dt><dd className={cn("mb-1 break-all", letters && "font-code")}>{value}</dd></Fragment>)}</dl>;
}

function Told({ details, several, types, outside, action, titleRef, onOpen, more, busy, problem }: { details: ThingDetails; several: boolean; types: GraphView["types"]; outside?: boolean; action?: ReactNode; titleRef: RefObject<HTMLHeadingElement | null>; onOpen: (id: string) => void; more: () => void; busy: boolean; problem: GraphProblem | null }) {
  const t = useTranslations("graph"), nameOf = useTypeName(), { Link } = useApp(), SourceIcon = details.thing.code ? FileCode : FileText, { thing, thing: { code }, note, connections, hasMore, documents, datasets } = details;
  return (
    <>
      <div><h2 ref={titleRef} tabIndex={-1} className={cn("break-words text-heading outline-none", code && "font-code")}>{shortName(thing)}</h2><p className="mt-1"><Badge><TypeDot types={types} type={thing.type} code={code?.kind} />{nameOf(thing.type, code?.kind)}</Badge></p>{note && <p className="mt-2 break-words text-body">{note}</p>}{code && <Place name={thing.name} type={thing.type} code={code} />}{several && <p className="mt-2 flex flex-wrap gap-1.5">{datasets.map(({ id, name }) => <Badge key={id}><Database aria-hidden className="size-3" />{name}</Badge>)}</p>}</div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
      {outside && <p className="text-caption text-muted">{t("outside")}</p>}
      <section aria-label={t("connections")} className="grid gap-2">
        <h3 className="text-control font-semibold">{t("connections")} <span className="font-normal text-muted">{thing.links}</span></h3>
        {connections.length === 0 ? <p className="text-control text-muted">{t("noConnections")}</p>
          : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{connections.map(({ thing: other, label, outward }) => <ThingLine key={`${label} ${other.id} ${outward}`} thing={other} types={types} before={t(outward ? "outward" : "inward", { label })} onOpen={onOpen} />)}</ul>}
        <GraphTrouble problem={problem} />
        {hasMore && <Button className="justify-self-center" busy={busy} onClick={more}>{t("more")}</Button>}
      </section>
      {(!code || documents.length > 0) && <section aria-label={t(code ? "code.from" : "documents")} className="grid gap-1">
        <h3 className="text-control font-semibold">{t(code ? "code.from" : "documents")}</h3>
        {documents.length === 0 ? <p className="text-control text-muted">{t("noDocuments")}</p> : <ul>{documents.map(({ id, name, dataset }) => <li key={id}><Link href={`/datasets/${dataset.id}/documents/${id}`} className="flex min-h-11 items-center gap-2 text-control underline underline-offset-4 xl:min-h-8"><SourceIcon aria-hidden className="size-4 shrink-0 text-muted" /><span className="min-w-0 break-words">{name}{several && <span className="text-muted"> · {dataset.name}</span>}</span></Link></li>)}</ul>}
      </section>}
    </>
  );
}
