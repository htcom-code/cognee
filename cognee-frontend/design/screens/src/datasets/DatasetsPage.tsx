import { Button, cn, Dialog, Input, Loading, Notice } from "@cognee-ui/core";
import { ArrowLeft, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type ComponentType, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { useFresh } from "../shell/time";
import { Beside } from "./Beside";
import { ReaderPage, type ReaderLayoutProps } from "./ReaderPage";
import { SharedWith } from "./work-parts";
import { datasetName, type Dataset, type DatasetsProblem, type DatasetsServer } from "./types";
import type { DatasetWorkServer, KeptFiles } from "./work";

export const DATASET_TABS = ["documents", "topics", "method"] as const;
export type DatasetTab = (typeof DATASET_TABS)[number];

/** Where the list and an open dataset have their place. What is done with them is the same in each. */
export interface DatasetsLayoutProps {
  datasets: Dataset[];
  datasetId: string | null;
  tab: DatasetTab;
  work: DatasetWorkServer;
  /** Null for somebody who may not create one here. */
  onCreate: (() => void) | null;
  /** What such a person reads and can ask for, above the list or in its place. */
  reader: ReactNode;
  /** Files that have not arrived, of all datasets. */
  kept: KeptFiles[];
  onKept: () => Promise<void>;
  onShare: (dataset: Dataset) => void;
  onChanged: () => void;
  onGone: () => void;
}

export interface DatasetsPageProps {
  server: DatasetsServer;
  work: DatasetWorkServer;
  /** All three from the address. A document is open at `/datasets/<id>/documents/<documentId>`. */
  datasetId: string | null;
  tab: DatasetTab;
  documentId: string | null;
  renderShare: (dataset: { id: string; name: string }, onClose: () => void) => ReactNode;
  renderReader: (datasetCount: number) => ReactNode;
  Layout?: ComponentType<DatasetsLayoutProps>;
  Reader?: ComponentType<ReaderLayoutProps>;
}

/** Asks again by itself while files are on their way from another window. */
function useKept({ kept: keeper }: DatasetWorkServer) {
  const [kept, setKept] = useState<KeptFiles[]>([]), sending = kept.some((one) => one.sending);
  const look = useCallback(async () => { if (keeper) setKept(await keeper.list()); }, [keeper]);
  useEffect(() => { void look(); }, [look]);
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(() => void look(), 5000);
    return () => clearInterval(timer);
  }, [sending, look]);
  return { kept, look };
}

export function DatasetsPage({ server, work, datasetId, tab, documentId, renderShare, renderReader, Layout = Beside, Reader = ReaderPage }: DatasetsPageProps) {
  const t = useTranslations("datasets");
  const { go } = useApp();
  const { answer, retry, refresh, look } = useAnswer(() => server.list(), "list");
  const { kept, look: lookKept } = useKept(work);
  // Only a build changes the list by itself.
  const building = answer?.ok === true && answer.value.datasets.some(({ state }) => state === "building");
  useFresh(useCallback(() => { if (building) look(); }, [building, look]));
  const [creating, setCreating] = useState(false);
  const [sharing, setSharing] = useState<Dataset | null>(null);
  if (!answer?.ok) {
    return (
      <div className="mx-auto grid max-w-5xl gap-4">
        <h1 className="text-title">{t("title")}</h1>
        {answer ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice> : <Loading>{t("loading")}</Loading>}
      </div>
    );
  }
  const { datasets, mayCreate } = answer.value, read = documentId ? datasets.find(({ id }) => id === datasetId) : undefined;
  if (read && documentId) return <Reader key={read.id} dataset={read} documentId={documentId} server={work} onDeleted={() => { refresh(); go(`/datasets/${read.id}`); }} />;
  return (
    <>
      <Layout datasets={datasets} datasetId={datasetId} tab={tab} work={work} onCreate={mayCreate ? () => setCreating(true) : null} reader={mayCreate ? null : renderReader(datasets.length)}
        kept={kept} onKept={lookKept} onShare={setSharing} onChanged={refresh} onGone={() => { refresh(); go("/datasets"); }} />
      {creating && (
        <CreateDialog server={server} onClose={() => setCreating(false)}
          onCreated={(dataset) => { setCreating(false); refresh(); go(`/datasets/${dataset.id}`); setSharing(dataset); }} />
      )}
      {sharing && renderShare({ id: sharing.id, name: sharing.name }, () => { setSharing(null); refresh(); })}
    </>
  );
}

/** Whose it is, with whom it is shared, and the way back to the list. `alone` is on a page of its own. */
export function DatasetHead({ dataset, onShare, alone }: { dataset: Dataset; onShare: () => void; alone?: boolean }) {
  const t = useTranslations("datasets"), { Link } = useApp(), Title = alone ? "h1" : "h2";
  return (
    <header className="flex flex-wrap items-start gap-3">
      <Link href="/datasets" className={cn("flex min-h-11 basis-full items-center gap-2 text-control text-muted", !alone && "lg:hidden")}><ArrowLeft aria-hidden className="size-4" />{t("back")}</Link>
      <div className="min-w-0 flex-1">
        <Title className="break-words text-title">{dataset.name}</Title>
        <p className="mt-1 break-words text-control text-muted">{dataset.owner.isYou ? t("ownerYou") : t("owner", { email: dataset.owner.email })} · {t("yourLevel", { level: t(`levels.${dataset.level}`) })}</p>
        <p className="mt-2"><SharedWith dataset={dataset} /></p>
      </div>
      {dataset.mayShare && <Button onClick={onShare}><UserPlus aria-hidden className="size-4" />{t("share")}</Button>}
    </header>
  );
}

function CreateDialog({ server, onClose, onCreated }: { server: DatasetsServer; onClose: () => void; onCreated: (dataset: Dataset) => void }) {
  const t = useTranslations("datasets");
  const [name, setName] = useState(""), saved = datasetName(name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DatasetsProblem | "noName" | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!saved) return setProblem("noName");
    setBusy(true);
    const answer = await server.create(saved);
    if (answer.ok) return onCreated(answer.value);
    setBusy(false);
    setProblem(answer.problem);
  }

  return (
    <Dialog title={t("create")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button type="submit" form="create-dataset" variant="primary" busy={busy}>{t("createDo")}</Button></>}>
      <form id="create-dataset" noValidate onSubmit={(event) => void submit(event)} className="grid gap-1.5">
        <label htmlFor="dataset-name" className="text-control font-semibold">{t("name")}</label>
        <Input id="dataset-name" autoComplete="off" value={name} aria-invalid={problem !== null} aria-describedby={problem ? "dataset-name-problem dataset-name-note" : "dataset-name-note"}
          onChange={(event) => { setName(event.target.value); setProblem(null); }} />
        <p id="dataset-name-note" className="break-words text-control text-muted">{saved && saved !== name.trim() ? t("nameSaved", { name: saved }) : t("nameNote")}</p>
        {problem && <p id="dataset-name-problem" role="alert" className="text-control text-danger">{t(`problems.${problem}`)}</p>}
      </form>
    </Dialog>
  );
}
