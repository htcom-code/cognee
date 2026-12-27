import { Button, cn, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { STAYS } from "../shell/stays";
import { DocumentBody, DocumentHead, DocumentThings, useDocument } from "./reader-parts";
import type { Dataset } from "./types";
import type { DatasetWorkServer, DocumentPage } from "./work";

/** Where an open document has its place. What is shown of it is the same in each. It stays while another document is opened. */
export interface ReaderLayoutProps { dataset: Dataset; documentId: string; server: DatasetWorkServer; onDeleted: () => void }

/** The documents of the dataset stay at the side, and the next one is one press away. */
export function ReaderPage({ dataset, documentId, server, onDeleted }: ReaderLayoutProps) {
  const t = useTranslations("work"), { Link } = useApp(), asked = useDocument(server, dataset.id, documentId);
  const [find, setFind] = useState(""), [rest, setRest] = useState<DocumentPage | null>(null);
  // Opening the dataset gives the same first page, and tells whether its graph is being built.
  const [building, setBuilding] = useState<boolean>();
  const { answer, retry } = useAnswer(async () => {
    if (find) return server.documents(dataset.id, { find, after: null });
    const opened = await server.open(dataset.id);
    setBuilding(opened.ok && opened.value.build.state === "building");
    return opened;
  }, `beside ${dataset.id} ${find}`);
  const first = answer?.ok ? answer.value : null, documents = [...(first?.documents ?? []), ...(rest?.documents ?? [])], hasMore = (rest ?? first)?.hasMore;
  // One further down in the list than what was read, opened by its address.
  const elsewhere = first && !find.trim() && asked.answer?.ok && !documents.some(({ id }) => id === documentId) ? { id: documentId, name: asked.answer.value.document.name } : null;
  async function more() {
    const next = await server.documents(dataset.id, { find, after: documents.at(-1)?.id ?? null });
    if (next.ok) setRest({ documents: [...(rest?.documents ?? []), ...next.value.documents], hasMore: next.value.hasMore });
  }
  return (
    <div className="mx-auto grid max-w-6xl items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <div className={cn("grid gap-3", STAYS)}>
        <Link href={`/datasets/${dataset.id}`} className="flex min-h-11 items-center gap-2 text-control text-muted"><ArrowLeft aria-hidden className="size-4 shrink-0" /><span className="min-w-0 break-words">{dataset.name}</span></Link>
        <nav aria-label={t("documents")} className="hidden gap-3 lg:grid">
          <SearchInput aria-label={t("find")} placeholder={t("find")} value={find} onChange={(event) => { setFind(event.target.value); setRest(null); }} />
          {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`, { most: "", kinds: "" })}</Notice>
            : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{[...(elsewhere ? [elsewhere] : []), ...documents].map(({ id, name }) => <li key={id}><Link href={`/datasets/${dataset.id}/documents/${id}`} aria-current={id === documentId ? "page" : undefined} className={cn("flex min-h-11 items-center px-3 py-2 text-control", id === documentId && "bg-selected font-semibold")}><span className="min-w-0 break-words">{name}</span></Link></li>)}</ul>}
          {hasMore && <Button onClick={() => void more()}>{t("more")}</Button>}
        </nav>
      </div>
      <article key={documentId} className="grid min-w-0 gap-5"><DocumentHead alone building={building} asked={asked} dataset={dataset} server={server} onDeleted={onDeleted} /><DocumentBody asked={asked} /><DocumentThings asked={asked} datasetId={dataset.id} /></article>
    </div>
  );
}
