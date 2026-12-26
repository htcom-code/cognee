import { Badge, Button, cn, Dialog, Input, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { ArrowLeft, FileText, Plus, UserPlus } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import { TopicMap } from "./TopicMap";
import type { Dataset, DatasetsProblem, DatasetsServer } from "./types";

export interface DatasetsPageProps {
  server: DatasetsServer;
  /** From the address. Without it a wide window shows the first dataset, and a narrow one the list. */
  datasetId: string | null;
  renderShare: (dataset: { id: string; name: string }, onClose: () => void) => ReactNode;
  /** For somebody who cannot create a dataset here: says so and lets them ask, above the list or in its place. */
  renderReader: (datasetCount: number) => ReactNode;
  /** Another way to show the open one. */
  renderDetails?: (dataset: Dataset, act: { onShare: () => void; refresh: () => void }) => ReactNode;
}

export function DatasetsPage({ server, datasetId, renderShare, renderReader, renderDetails }: DatasetsPageProps) {
  const t = useTranslations("datasets");
  const { go } = useApp();
  const { answer, retry, refresh } = useAnswer(() => server.list(), "list");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [sharing, setSharing] = useState<Dataset | null>(null);

  if (!answer) return <><h1 className="text-title">{t("title")}</h1><Loading>{t("loading")}</Loading></>;
  if (!answer.ok) {
    return (
      <div className="grid gap-4">
        <h1 className="text-title">{t("title")}</h1>
        <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>
      </div>
    );
  }

  const { datasets, mayCreate } = answer.value;
  const found = datasets.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()));
  const open = datasets.find(({ id }) => id === datasetId) ?? (datasetId === null ? datasets[0] : undefined);
  const create = mayCreate && <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden className="size-4" />{t("create")}</Button>;

  return (
    <div className="mx-auto max-w-7xl">
      <div className={cn("mb-5 flex flex-wrap items-center gap-3", datasetId !== null && "max-lg:hidden")}>
        <h1 className="flex-1 text-title">{t("title")}</h1>
        {create}
      </div>
      {!mayCreate && <div className={cn("mb-5", datasetId !== null && "max-lg:hidden")}>{renderReader(datasets.length)}</div>}
      {datasets.length === 0 ? mayCreate && (
        <div className="rounded-card border border-line bg-surface px-6 py-14 text-center">
          <h2 className="text-heading">{t("empty")}</h2>
          <p className="mx-auto mt-1 max-w-md text-body text-muted">{t("emptyNote")}</p>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <section aria-label={t("list")} className={cn("min-w-0", datasetId !== null && "max-lg:hidden")}>
            <SearchInput aria-label={t("find")} placeholder={t("find")} value={query} onChange={(event) => setQuery(event.target.value)} className="mb-3" />
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {found.map((dataset) => <Row key={dataset.id} dataset={dataset} open={dataset === open} onShare={() => setSharing(dataset)} />)}
              {found.length === 0 && <li className="px-4 py-8 text-center text-control text-muted">{t("notFound", { query })}</li>}
            </ul>
          </section>
          <div className={cn("min-w-0", datasetId === null && "max-lg:hidden")}>
            {open ? renderDetails?.(open, { onShare: () => setSharing(open), refresh }) ?? <Details key={open.id} dataset={open} server={server} onShare={() => setSharing(open)} /> : <Notice tone="warning">{t("gone")}</Notice>}
          </div>
        </div>
      )}
      {creating && (
        <CreateDataset server={server} onClose={() => setCreating(false)}
          onCreated={(dataset) => { setCreating(false); refresh(); go(`/datasets/${dataset.id}`); setSharing(dataset); }} />
      )}
      {sharing && renderShare({ id: sharing.id, name: sharing.name }, () => { setSharing(null); refresh(); })}
    </div>
  );
}

export function SharedWith({ dataset }: { dataset: Dataset }) {
  const t = useTranslations("datasets");
  if (!dataset.shared) return null;
  const { team, others } = dataset.shared;
  if (team) return <Badge tone="selected">{t("sharedTeam")}</Badge>;
  return <Badge>{others > 0 ? t("sharedOthers", { count: others }) : t("sharedNobody")}</Badge>;
}

function Row({ dataset, open, onShare }: { dataset: Dataset; open: boolean; onShare: () => void }) {
  const t = useTranslations("datasets");
  const { Link } = useApp();
  return (
    <li className={cn("flex items-center gap-2 pr-2", open && "lg:bg-selected lg:text-on-selected")}>
      <Link href={`/datasets/${dataset.id}`} aria-current={open ? "true" : undefined} className="min-w-0 flex-1 rounded-control px-4 py-3">
        <span className="block font-semibold text-body">{dataset.name}</span>
        <span className={cn("mt-0.5 block text-caption text-muted", open && "lg:text-on-selected")}>
          {dataset.owner.isYou ? t("ownerYou") : t("owner", { email: dataset.owner.email })} · {t("documentCount", { count: dataset.documentCount })}
        </span>
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          <SharedWith dataset={dataset} />
          {!dataset.owner.isYou && <Badge>{t("yourLevel", { level: t(`levels.${dataset.level}`) })}</Badge>}
        </span>
      </Link>
      {dataset.mayShare && (
        <Button variant="ghost" size="icon" aria-label={t("shareNamed", { name: dataset.name })} onClick={onShare}><UserPlus aria-hidden className="size-5" /></Button>
      )}
    </li>
  );
}

function Details({ dataset, server, onShare }: { dataset: Dataset; server: DatasetsServer; onShare: () => void }) {
  const t = useTranslations("datasets");
  const ago = useAgo();
  const { Link } = useApp();
  const { answer, retry } = useAnswer(() => server.details(dataset.id), dataset.id);
  return (
    <article className="rounded-card border border-line bg-surface">
      <header className="flex flex-wrap items-start gap-3 border-b border-line p-4 sm:p-5">
        <Link href="/datasets" className="flex min-h-11 basis-full items-center gap-2 text-control text-muted lg:hidden"><ArrowLeft aria-hidden className="size-4" />{t("back")}</Link>
        <div className="min-w-0 flex-1">
          <h2 className="text-title">{dataset.name}</h2>
          <p className="mt-1 text-control text-muted">
            {dataset.owner.isYou ? t("ownerYou") : t("owner", { email: dataset.owner.email })} · {t("yourLevel", { level: t(`levels.${dataset.level}`) })}
          </p>
          <p className="mt-2"><SharedWith dataset={dataset} /></p>
        </div>
        {dataset.mayShare && <Button variant="primary" onClick={onShare}><UserPlus aria-hidden className="size-4" />{t("share")}</Button>}
      </header>
      <div className="grid gap-6 p-4 sm:p-5">
        {!answer && <Loading>{t("loading")}</Loading>}
        {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>}
        {answer?.ok && (
          <>
            {answer.value.topics.length > 1 && (
              <section>
                <h3 className="text-heading">{t("topics")}</h3>
                <TopicMap topics={answer.value.topics} topicLinks={answer.value.topicLinks} label={t("topics")} />
              </section>
            )}
            <section>
              <h3 className="text-heading">{t("documents")}</h3>
              {answer.value.documents.length === 0 ? <p className="mt-1 text-control text-muted">{t("noDocuments")}</p> : (
                <ul className="mt-1 divide-y divide-line">
                  {answer.value.documents.map((document) => (
                    <li key={document.id} className="flex items-center gap-3 py-2.5">
                      <FileText aria-hidden className="size-4 shrink-0 text-muted" />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-control">{document.name}</span>
                        <span className="block font-mono text-caption text-muted">{ago(document.addedAt)}</span>
                      </span>
                      <Badge tone={{ ready: "success", working: "warning", failed: "danger" }[document.state] as "success" | "warning" | "danger"}>{t(`states.${document.state}`)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </article>
  );
}

export function CreateDataset({ server, onClose, onCreated }: { server: DatasetsServer; onClose: () => void; onCreated: (dataset: Dataset) => void }) {
  const t = useTranslations("datasets");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DatasetsProblem | "noName" | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) return setProblem("noName");
    setBusy(true);
    const answer = await server.create(name.trim());
    if (answer.ok) return onCreated(answer.value);
    setBusy(false);
    setProblem(answer.problem);
  }

  return (
    <Dialog title={t("create")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button type="submit" form="create-dataset" variant="primary" busy={busy}>{t("createDo")}</Button></>}>
      <form id="create-dataset" noValidate onSubmit={(event) => void submit(event)} className="grid gap-1.5">
        <label htmlFor="dataset-name" className="text-control font-semibold">{t("name")}</label>
        <Input id="dataset-name" autoComplete="off" value={name} aria-invalid={problem !== null} aria-describedby={problem ? "dataset-name-problem" : undefined}
          onChange={(event) => { setName(event.target.value); setProblem(null); }} />
        {problem && <p id="dataset-name-problem" role="alert" className="text-control text-danger">{t(`problems.${problem}`)}</p>}
      </form>
    </Dialog>
  );
}
