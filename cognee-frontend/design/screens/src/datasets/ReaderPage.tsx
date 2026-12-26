import { ArrowLeft } from "lucide-react";
import { useApp } from "../shell/context";
import type { Dataset } from "./types";
import type { DatasetWorkServer } from "./work";
import { DocumentBody, DocumentHead, DocumentThings, useDocument } from "./reader-parts";

/** Where an open document has its place. What is shown of it is the same in each. */
export interface ReaderLayoutProps { dataset: Dataset; documentId: string; server: DatasetWorkServer; onDeleted: () => void }

/** A document is a page of its own: the file has the width, and what was found in it stands beside. */
export function ReaderPage({ dataset, documentId, server, onDeleted }: ReaderLayoutProps) {
  const { Link } = useApp(), asked = useDocument(server, dataset.id, documentId);
  return (
    <article className="mx-auto grid max-w-6xl gap-5">
      <Link href={`/datasets/${dataset.id}`} className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4 shrink-0" /><span className="min-w-0 break-words">{dataset.name}</span></Link>
      <DocumentHead alone asked={asked} dataset={dataset} server={server} onDeleted={onDeleted} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]"><DocumentBody asked={asked} /><DocumentThings asked={asked} datasetId={dataset.id} /></div>
    </article>
  );
}
