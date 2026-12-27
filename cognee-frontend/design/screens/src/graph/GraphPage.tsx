import { Button, Loading, Notice, Select } from "@cognee-ui/core";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { DatasetsServer } from "../datasets/types";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { GraphTrouble, type GraphLayoutProps } from "./parts";
import { MOST_SHOWN, type GraphServer, type GraphView } from "./types";
import { WholeGraph } from "./WholeGraph";

export interface GraphPageProps {
  server: GraphServer;
  datasets: Pick<DatasetsServer, "list">;
  /** Both from the address. Without a dataset the first one with a graph is shown. */
  datasetId: string | null;
  thingId: string | null;
  Layout?: ComponentType<GraphLayoutProps>;
}

export function GraphPage({ server, datasets, datasetId, thingId, Layout = WholeGraph }: GraphPageProps) {
  const t = useTranslations("graph"), { go, Link } = useApp(), { answer, retry } = useAnswer(() => datasets.list(), "graph datasets");
  const all = answer?.ok ? answer.value.datasets : [], shown = datasetId ? all.find(({ id }) => id === datasetId) : all.find(({ hasGraph }) => hasGraph) ?? all.find(({ documentCount }) => documentCount > 0) ?? all[0];
  return (
    <div className="mx-auto grid max-w-7xl gap-5">
      <div className="flex flex-wrap items-center gap-3"><h1 className="flex-1 text-title">{t("title")}</h1>{all.length > 0 && <Select aria-label={t("dataset")} className="min-w-0 max-w-full" value={shown?.id ?? "-"} otherwise={t("choose")} onChange={(id) => go(`/graph/${id}`)} options={all.map(({ id, name }) => ({ value: id, label: name }))} />}</div>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <GraphTrouble problem={answer.problem === "nameTaken" ? "unknown" : answer.problem} retry={retry} />
        : shown ? <Opened key={shown.id} server={server} datasetId={shown.id} thingId={thingId} Layout={Layout} />
        : all.length > 0 ? <Notice tone="warning">{t("goneDataset")}</Notice>
        : <Blank title={t("noDatasets")} note={t("noDatasetsNote")}><Link href="/datasets" className={linkButton(true)}>{t("toDatasets")}</Link></Blank>}
    </div>
  );
}

function Blank({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{title}</h2><p className="mx-auto mb-4 mt-1 max-w-md text-body text-muted">{note}</p>{children}</div>;
}

function Opened({ server, datasetId, thingId, Layout }: { server: GraphServer; datasetId: string; thingId: string | null; Layout: ComponentType<GraphLayoutProps> }) {
  const t = useTranslations("graph"), { go, Link } = useApp();
  const [type, setType] = useState<string | null>(null), [last, setLast] = useState<GraphView | null>(null), [types, setTypes] = useState<GraphView["types"]>([]);
  const { answer, retry, look } = useAnswer(() => server.view(datasetId, { most: MOST_SHOWN, type }), `view ${datasetId} ${type}`);
  const building = answer?.ok === true && answer.value.state === "building";
  useEffect(() => { if (answer?.ok) { setLast(answer.value); if (type === null) setTypes(answer.value.types); } }, [answer, type]);
  useEffect(() => {
    if (!building) return;
    const timer = setInterval(look, 10_000);
    return () => clearInterval(timer);
  }, [building, look]);
  // While another type is asked for, the picture before it stays.
  const view = answer?.ok ? answer.value : answer ? null : last, colours = types.length ? types : view?.types ?? [];
  if (answer && !answer.ok) return <GraphTrouble problem={answer.problem} retry={retry} />;
  if (!view) return <Loading>{t("loading")}</Loading>;
  const toDataset = <Link href={`/datasets/${datasetId}`} className={linkButton(false)}>{t("toDataset")}</Link>;
  if (view.thingCount === 0) {
    const why = view.documentCount === 0 ? "empty" : view.state === "building" ? "building" : view.state === "failed" ? "failed" : view.state === "behind" ? "behind" : "nothing";
    return <Blank title={t(`blank.${why}`)} note={t(`blankNote.${why}`)}>{toDataset}</Blank>;
  }
  return (
    <>
      {(view.state === "building" || view.state === "failed" || view.state === "outdated" || view.state === "behind") && <Notice tone={view.state === "building" ? "info" : "warning"} action={toDataset}>{t(`states.${view.state}`)}</Notice>}
      <p className="text-control text-muted">{t("counts", { things: view.thingCount, links: view.linkCount })}</p>
      <Layout datasetId={datasetId} server={server} view={view} types={colours} type={type} onType={setType} open={thingId} onOpen={(id) => go(id ? `/graph/${datasetId}/${encodeURIComponent(id)}` : `/graph/${datasetId}`)} />
      {view.things.length === 0 && <Button onClick={() => setType(null)}>{t("allTypes")}</Button>}
    </>
  );
}
