import { Button, Loading, Notice, Select } from "@cognee-ui/core";
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { DatasetsServer } from "../datasets/types";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useFresh } from "../shell/time";
import type { Kept } from "./all/AllThings";
import { ChooseDatasets } from "./ChooseDatasets";
import { LoadAll } from "./LoadAll";
import { GraphTrouble, type GraphLayoutProps } from "./parts";
import { GRAPH_LOOKS, MOST_SHOWN, type GraphLook, type GraphServer, type GraphView } from "./types";
import { WholeGraph } from "./WholeGraph";

export interface GraphPageProps {
  server: GraphServer;
  datasets: Pick<DatasetsServer, "list">;
  /** All three from the address: `/graph/<dataset>/<thing>/to/<other thing>`. Without a dataset the first one is shown in which something was found. Several have a `~` between them. */
  datasetId: string | null;
  thingId: string | null;
  /** The other end of the way that is shown. */
  toId: string | null;
  /** In place of all the ways to look at it. */
  Layout?: ComponentType<GraphLayoutProps>;
}

/** In no id, and no browser writes it another way in an address. */
const BETWEEN = "~";
const SEVERAL = "several";
const placeOf = (datasetIds: string[], ...things: string[]) => ["/graph", datasetIds.join(BETWEEN), ...things.map(encodeURIComponent)].join("/");

export function GraphPage({ server, datasets, datasetId, thingId, toId, Layout }: GraphPageProps) {
  const t = useTranslations("graph"), { go, Link } = useApp(), { answer, retry, look } = useAnswer(() => datasets.list(), "graph datasets");
  const [choosing, setChoosing] = useState(false), [empty, setEmpty] = useState<ReadonlyMap<string, GraphView>>(new Map());
  const all = answer?.ok ? answer.value.datasets : [], none = answer?.ok === true && all.length === 0, reads = answer?.ok === true && !answer.value.mayCreate;
  // One may be shared while the person waits here.
  useFresh(useCallback(() => { if (none) look(); }, [none, look]));
  const inTurn = datasetId ? [] : [all.filter(({ hasGraph }) => hasGraph), all.filter(({ documentCount }) => documentCount > 0), all].find(({ length }) => length > 0) ?? [];
  // Which one has something is known only after it was read. The first is shown when none of them has.
  const next = inTurn.find(({ id }) => !empty.has(id)), asked = datasetId?.split(BETWEEN) ?? [], known = all.filter(({ id }) => asked.includes(id)), several = asked.length > 1;
  const shown = datasetId ? (known.length === new Set(asked).size ? known[0] : undefined) : next ?? inTurn[0], ids = datasetId ? known.map(({ id }) => id) : shown ? [shown.id] : [], read = !datasetId && !next && shown ? empty.get(shown.id) : undefined;
  const mayBuild = all.some(({ id, level }) => ids.includes(id) && level !== "view");
  return (
    <div className="mx-auto grid max-w-7xl gap-5">
      <div className="flex flex-wrap items-center gap-3"><h1 className="flex-1 text-title">{t("title")}</h1>{all.length > 0 && <Select aria-label={t("dataset")} className="min-w-0 max-w-full" value={shown && !several ? shown.id : "-"} otherwise={several ? t("several.chosen", { count: asked.length }) : t("choose")} onChange={(id) => id === SEVERAL ? setChoosing(true) : go(placeOf([id]))}
        options={[...all.map(({ id, name }) => ({ value: id, label: name })), ...(all.length > 1 ? [{ value: SEVERAL, label: t("several.pick") }] : [])]} />}</div>
      {choosing && <ChooseDatasets all={all} chosen={ids} onClose={() => setChoosing(false)} onChosen={(chosen) => { setChoosing(false); go(placeOf(chosen)); }} />}
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <GraphTrouble problem={answer.problem === "nameTaken" ? "unknown" : answer.problem} retry={retry} />
        : shown && read && read.state !== "building" ? <NothingFound view={read} datasetIds={ids} mayBuild={mayBuild} />
        : shown ? <Opened key={ids.join(BETWEEN)} onNothing={next && !datasetId ? (view) => setEmpty((before) => new Map(before).set(shown.id, view)) : undefined} server={server} datasetIds={ids} mayBuild={mayBuild} thingId={thingId} toId={toId} Layout={Layout} onChoose={() => setChoosing(true)} />
        : all.length > 0 ? <GoneDatasets several={several} onChoose={() => setChoosing(true)} />
        : <Blank title={t(reads ? "nothingShared" : "noDatasets")} note={t(reads ? "nothingSharedNote" : "noDatasetsNote")}><Link href="/datasets" className={linkButton(true)}>{t("toDatasets")}</Link></Blank>}
    </div>
  );
}

function Blank({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{title}</h2><p className="mx-auto mb-4 mt-1 max-w-md text-body text-muted">{note}</p>{children}</div>;
}

/** Of several, all go when one does: what is left would look like all of it. */
function GoneDatasets({ several, onChoose }: { several: boolean; onChoose: () => void }) {
  const t = useTranslations("graph");
  return <Notice tone="warning" action={several && <Button onClick={onChoose}>{t("several.again")}</Button>}>{t(several ? "several.gone" : "goneDataset")}</Notice>;
}

/** One dataset is opened. Several are found in the list. */
const ToDatasets = ({ datasetIds }: { datasetIds: string[] }) => { const t = useTranslations("graph"), { Link } = useApp(); return <Link href={datasetIds.length > 1 ? "/datasets" : `/datasets/${datasetIds[0]}`} className={linkButton(false)}>{t(datasetIds.length > 1 ? "toDatasets" : "toDataset")}</Link>; };

function NothingFound({ view, datasetIds, mayBuild }: { view: GraphView; datasetIds: string[]; mayBuild: boolean }) {
  const t = useTranslations("graph");
  const why = view.documentCount === 0 ? "empty" : view.state === "building" ? "building" : view.state === "failed" ? "failed" : view.state === "behind" ? "behind" : "nothing";
  return <Blank title={t(`blank.${why}`)} note={t(`blankNote.${!mayBuild && (why === "failed" || why === "behind") ? "reader" : why}`)}><ToDatasets datasetIds={datasetIds} /></Blank>;
}

/** One choice of four. Side by side where there is room, on a phone a list that opens. */
function Looks({ look, onLook }: { look: GraphLook; onLook: (look: GraphLook) => void }) {
  const t = useTranslations("graph.looks");
  return (
    <>
      <div role="group" aria-label={t("title")} className="flex gap-1.5 max-sm:hidden">{GRAPH_LOOKS.map((one) => <Button key={one} aria-pressed={look === one} variant={look === one ? "primary" : undefined} onClick={() => onLook(one)}>{t(one)}</Button>)}</div>
      <label className="flex w-full items-center gap-3 text-control sm:hidden"><span aria-hidden>{t("title")}</span><Select aria-label={t("title")} className="flex-1" value={look} onChange={onLook} options={GRAPH_LOOKS.map((one) => ({ value: one, label: t(one) }))} /></label>
    </>
  );
}

function Opened({ server, datasetIds, mayBuild, thingId, toId, Layout, onChoose, onNothing }: { server: GraphServer; datasetIds: string[]; mayBuild: boolean; thingId: string | null; toId: string | null; Layout?: ComponentType<GraphLayoutProps>; onChoose: () => void; /** Another dataset can be shown in place of one without anything. */ onNothing?: (view: GraphView) => void }) {
  const t = useTranslations("graph"), { go, graphLook, setGraphLook } = useApp(), look = Layout ? "most" : graphLook, kept = useRef<Kept | null>(null), several = datasetIds.length > 1, [shared, setShared] = useState(false);
  const [type, setType] = useState<string | null>(null), [last, setLast] = useState<GraphView | null>(null), [types, setTypes] = useState<GraphView["types"]>([]);
  // The other ways have all things already, and take away what is not asked for themselves.
  const which = look === "most" ? { type, shared } : { type: null, shared: false };
  const { answer, retry, look: again } = useAnswer(() => server.view(datasetIds, { most: MOST_SHOWN, ...which }), `view ${datasetIds} ${which.type} ${which.shared}`);
  const building = answer?.ok === true && answer.value.state === "building";
  useEffect(() => { if (answer?.ok) { setLast(answer.value); if (which.type === null) setTypes(answer.value.types); } }, [answer, which.type]);
  const nothing = answer?.ok === true && which.type === null && answer.value.thingCount === 0 ? answer.value : null;
  useEffect(() => { if (nothing) onNothing?.(nothing); }, [nothing]);
  useEffect(() => {
    if (!building) return;
    const timer = setInterval(again, 10_000);
    return () => clearInterval(timer);
  }, [building, again]);
  // While another type is asked for, the picture before it stays.
  const view = answer?.ok ? answer.value : answer ? null : last, colours = types.length ? types : view?.types ?? [];
  if (several && answer && !answer.ok && answer.problem === "gone") return <GoneDatasets several onChoose={onChoose} />;
  if (answer && !answer.ok) return <GraphTrouble problem={answer.problem} retry={retry} />;
  if (!view || (nothing && onNothing)) return <Loading>{t("loading")}</Loading>;
  if (view.thingCount === 0) return <NothingFound view={view} datasetIds={datasetIds} mayBuild={mayBuild} />;
  const layout: GraphLayoutProps = { datasetIds, server, view, types: colours, type, onType: setType, shared, onShared: setShared, open: thingId, onOpen: (id) => go(id ? placeOf(datasetIds, id) : placeOf(datasetIds)), to: toId, onTo: (to) => { if (thingId) go(placeOf(datasetIds, thingId, "to", to)); } };
  return (
    <>
      {(view.state === "building" || view.state === "failed" || view.state === "outdated" || view.state === "behind") && <Notice tone={view.state === "building" ? "info" : "warning"} action={<ToDatasets datasetIds={datasetIds} />}>{t(`states.${view.state}`)}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-60 text-control text-muted">{t("counts", { things: view.thingCount, links: view.linkCount })}{several && <span className="block">{t("several.sameName")}</span>}</p>
        {several && (look === "most" || look === "filter") && <Button aria-pressed={shared} variant={shared ? "primary" : undefined} className="sm:mr-3" disabled={!shared && view.sharedCount === 0} onClick={() => setShared(!shared)}>{t("several.shared", { count: view.sharedCount })}</Button>}
        {!Layout && <Looks look={look} onLook={setGraphLook} />}
      </div>
      {Layout ? <Layout {...layout} /> : look === "most" ? <WholeGraph {...layout} /> : <LoadAll {...layout} look={look} kept={kept} />}
      {look === "most" && view.things.length === 0 && <Button onClick={() => { setType(null); setShared(false); }}>{t("allTypes")}</Button>}
    </>
  );
}
