import { Button, Loading, Notice, Select } from "@cognee-ui/core";
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { DatasetsServer } from "../datasets/types";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useFresh } from "../shell/time";
import { ChooseDatasets } from "./ChooseDatasets";
import { GraphTrouble, type GraphLayoutProps } from "./parts";
import { MOST_SHOWN, type GraphServer, type GraphView } from "./types";
import { WholeGraph } from "./WholeGraph";

export interface GraphPageProps {
  server: GraphServer;
  datasets: Pick<DatasetsServer, "list">;
  /** All three from the address: `/graph/<dataset>/<thing>/to/<other thing>`. Without a dataset the first one is shown in which something was found. Several have a `~` between them. */
  datasetId: string | null;
  thingId: string | null;
  /** The other end of the way that is shown. */
  toId: string | null;
  Layout?: ComponentType<GraphLayoutProps>;
}

/** In no id, and no browser writes it another way in an address. */
const BETWEEN = "~";
const SEVERAL = "several";
const placeOf = (datasetIds: string[], ...things: string[]) => ["/graph", datasetIds.join(BETWEEN), ...things.map(encodeURIComponent)].join("/");

export function GraphPage({ server, datasets, datasetId, thingId, toId, Layout = WholeGraph }: GraphPageProps) {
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

function Opened({ server, datasetIds, mayBuild, thingId, toId, Layout, onChoose, onNothing }: { server: GraphServer; datasetIds: string[]; mayBuild: boolean; thingId: string | null; toId: string | null; Layout: ComponentType<GraphLayoutProps>; onChoose: () => void; /** Another dataset can be shown in place of one without anything. */ onNothing?: (view: GraphView) => void }) {
  const t = useTranslations("graph"), { go } = useApp(), several = datasetIds.length > 1, [shared, setShared] = useState(false);
  const [type, setType] = useState<string | null>(null), [last, setLast] = useState<GraphView | null>(null), [types, setTypes] = useState<GraphView["types"]>([]);
  const { answer, retry, look } = useAnswer(() => server.view(datasetIds, { most: MOST_SHOWN, type, shared }), `view ${datasetIds} ${type} ${shared}`);
  const building = answer?.ok === true && answer.value.state === "building";
  useEffect(() => { if (answer?.ok) { setLast(answer.value); if (type === null) setTypes(answer.value.types); } }, [answer, type]);
  const nothing = answer?.ok === true && type === null && answer.value.thingCount === 0 ? answer.value : null;
  useEffect(() => { if (nothing) onNothing?.(nothing); }, [nothing]);
  useEffect(() => {
    if (!building) return;
    const timer = setInterval(look, 10_000);
    return () => clearInterval(timer);
  }, [building, look]);
  // While another type is asked for, the picture before it stays.
  const view = answer?.ok ? answer.value : answer ? null : last, colours = types.length ? types : view?.types ?? [];
  if (several && answer && !answer.ok && answer.problem === "gone") return <GoneDatasets several onChoose={onChoose} />;
  if (answer && !answer.ok) return <GraphTrouble problem={answer.problem} retry={retry} />;
  if (!view || (nothing && onNothing)) return <Loading>{t("loading")}</Loading>;
  if (view.thingCount === 0) return <NothingFound view={view} datasetIds={datasetIds} mayBuild={mayBuild} />;
  return (
    <>
      {(view.state === "building" || view.state === "failed" || view.state === "outdated" || view.state === "behind") && <Notice tone={view.state === "building" ? "info" : "warning"} action={<ToDatasets datasetIds={datasetIds} />}>{t(`states.${view.state}`)}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-60 text-control text-muted">{t("counts", { things: view.thingCount, links: view.linkCount })}{several && <span className="block">{t("several.sameName")}</span>}</p>
        {several && <Button aria-pressed={shared} variant={shared ? "primary" : undefined} disabled={!shared && view.sharedCount === 0} onClick={() => setShared(!shared)}>{t("several.shared", { count: view.sharedCount })}</Button>}
      </div>
      <Layout datasetIds={datasetIds} server={server} view={view} types={colours} type={type} onType={setType} open={thingId} onOpen={(id) => go(id ? placeOf(datasetIds, id) : placeOf(datasetIds))} to={toId} onTo={(to) => { if (thingId) go(placeOf(datasetIds, thingId, "to", to)); }} />
      {view.things.length === 0 && <Button onClick={() => { setType(null); setShared(false); }}>{t("allTypes")}</Button>}
    </>
  );
}
