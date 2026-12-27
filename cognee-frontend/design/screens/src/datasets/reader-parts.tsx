import { Badge, Button, cn, Loading, Notice } from "@cognee-ui/core";
import { ExternalLink, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { Markdown } from "../shell/Markdown";
import { useAgo } from "../shell/time";
import type { Dataset } from "./types";
import type { DatasetWorkServer, OpenDocument } from "./work";
import { DeleteDialog, mayEdit, useSize } from "./work-parts";

export const useDocument = (server: DatasetWorkServer, datasetId: string, documentId: string) => useAnswer(() => server.read(datasetId, documentId), `document ${datasetId} ${documentId}`);
export type AskedDocument = ReturnType<typeof useDocument>;

/** Its name, where it comes from, and what can be done with it. The name is there also before the answer. */
export function DocumentHead({ asked, dataset, server, building, alone, onDeleted }: { asked: AskedDocument; dataset: Dataset; server: DatasetWorkServer; /** Of the graph of the dataset. Left out as long as it is not known. */ building?: boolean; alone?: boolean; onDeleted: () => void }) {
  const t = useTranslations("work"), ago = useAgo(), size = useSize(), [deleting, setDeleting] = useState(false);
  const Title = alone ? "h1" : "h2", open = asked.answer?.ok ? asked.answer.value : null, document = open?.document;
  return (
    <header className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1 basis-72">
        <Title className={cn("break-words", alone ? "text-title" : "text-heading")}>{document?.name ?? t("document")}</Title>
        {document && <p className="mt-1 text-control text-muted">{[document.kind !== "file" && t(`kinds.${document.kind}`), document.bytes !== null && size(document.bytes), ago(document.addedAt)].filter(Boolean).join(" · ")}</p>}
        {document && !document.ready && building !== undefined && <p className="mt-2"><Badge tone="warning">{t(building ? "waits" : "notIn")}</Badge></p>}
      </div>
      {document && <div className="flex items-center gap-2">
        {open.file && <a href={open.file.address} download={document.name} className="inline-flex min-h-11 items-center gap-2 text-control font-semibold text-primary"><ExternalLink aria-hidden className="size-4" />{t("getFile")}</a>}
        {mayEdit(dataset) && dataset.level === "editAndDelete" && <Button variant="ghost" size="icon" aria-label={t("deleteNamed", { name: document.name })} onClick={() => setDeleting(true)}><Trash2 aria-hidden className="size-4" /></Button>}
      </div>}
      {deleting && document && <DeleteDialog title={t("deleteQuestion", { name: document.name })} go={() => server.removeDocument(dataset.id, document.id)} onGone={onDeleted} onClose={() => setDeleting(false)}><p className="text-body">{t("deleteDocumentNote")}</p></DeleteDialog>}
    </header>
  );
}

/** Text that people often write in Markdown, whatever its file is called. A Markdown file opens formatted, and the others as they were written. */
export function markdownIn({ document, extracted }: OpenDocument): "file" | "maybe" | null {
  if (extracted || document.kind === "repository" || /\.(csv|json)$/i.test(document.name)) return null;
  if (/\.(md|markdown)$/i.test(document.name)) return "file";
  return document.kind === "text" || /\.txt$/i.test(document.name) ? "maybe" : null;
}

type Shown = "page" | "text" | "formatted" | "written";
function ShowAs({ ways, value, onChange }: { ways: Shown[]; value: Shown; onChange: (way: Shown) => void }) {
  const t = useTranslations("work"), name = useId();
  return (
    <fieldset className="flex w-fit gap-1 rounded-control bg-sunken p-1"><legend className="sr-only">{t("shows")}</legend>
      {ways.map((one) => <label key={one} className={cn("flex min-h-11 cursor-pointer items-center rounded-control px-4 text-control has-focus-visible:outline-2 has-focus-visible:outline-primary", value === one ? "bg-surface font-semibold" : "text-muted")}><input type="radio" name={name} className="sr-only" checked={value === one} onChange={() => onChange(one)} />{t(`showsAs.${one}`)}</label>)}
    </fieldset>
  );
}

/** The file as it was added, or the text cognee took out of it. Where there are two ways to show it one changes between them. `under`: the level of the heading with its name. */
export function DocumentBody({ asked, under = 1 }: { asked: AskedDocument; under?: 1 | 2 }) {
  const t = useTranslations("work"), { answer, retry } = asked, [wanted, setWanted] = useState<Shown | null>(null);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={answer.problem !== "gone" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`, { most: "", kinds: "" })}</Notice>;
  const { document, text, extracted, cut, file } = answer.value, page = file?.page ?? null, markdown = markdownIn(answer.value);
  const ways: Shown[] = page ? (text === null ? ["page"] : ["page", "text"]) : text !== null && markdown ? ["formatted", "written"] : ["text"];
  const shown = wanted && ways.includes(wanted) ? wanted : markdown === "maybe" && ways.includes("written") ? "written" : ways[0];
  return (
    <section aria-label={document.name} className="grid min-w-0 gap-3">
      {ways.length > 1 && <ShowAs ways={ways} value={shown} onChange={setWanted} />}
      {shown === "page" ? <iframe title={document.name} src={`${page}#navpanes=0`} className="h-[70dvh] w-full rounded-card border border-line bg-surface" />
        : text === null ? <p className="rounded-card border border-line bg-surface px-5 py-10 text-center text-control text-muted">{t(document.ready ? "notText" : "notReadYet")}</p> : (
          <>
            {extracted && <p className="text-control text-muted">{t("extracted")}</p>}
            <div className="min-w-0 rounded-card border border-line bg-surface p-4 sm:p-6">{shown === "formatted" ? <Markdown text={text} under={under} /> : !extracted && /\.csv$/i.test(document.name) ? <Table text={text} label={document.name} /> : <p className="max-w-prose whitespace-pre-wrap break-words text-body">{text}</p>}</div>
            {cut && <p className="text-control text-muted">{t(file ? "cut" : "cutText")}</p>}
          </>
        )}
    </section>
  );
}

/** Values may stand in quotes, with commas, line ends and doubled quotes inside. */
export function rowsOf(text: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const sign = text[at], row = rows.at(-1)!;
    if (quoted) { if (sign !== '"') row[row.length - 1] += sign; else if (text[at + 1] === '"') { row[row.length - 1] += sign; at++; } else quoted = false; }
    else if (sign === '"' && row.at(-1) === "") quoted = true;
    else if (sign === ",") row.push("");
    else if (sign === "\n") rows.push([""]);
    else if (sign !== "\r") row[row.length - 1] += sign;
  }
  return rows.filter((row) => row.length > 1 || row[0] !== "");
}

function Table({ text, label }: { text: string; label: string }) {
  const [head = [], ...rows] = rowsOf(text);
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto">
      <table className="w-full text-left text-control"><thead><tr className="border-b border-line-strong">{head.map((one, at) => <th key={at} scope="col" className="px-3 py-2 font-semibold">{one}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">{rows.map((row, at) => <tr key={at}>{row.map((one, column) => <td key={column} className="px-3 py-2 align-top">{one}</td>)}</tr>)}</tbody></table>
    </div>
  );
}

/** What of this document is in the graph. Each leads to its place there. */
export function DocumentThings({ asked, datasetId }: { asked: AskedDocument; datasetId: string }) {
  const t = useTranslations("work"), { Link } = useApp();
  if (!asked.answer?.ok) return null;
  const { document, things, thingCount } = asked.answer.value;
  return (
    <section aria-label={t("things")} className="grid content-start gap-2">
      <h2 className="text-heading">{t("things")} {thingCount > 0 && <span className="text-control font-normal text-muted">{thingCount}</span>}</h2>
      {things.length === 0 ? <p className="text-control text-muted">{t(document.ready ? "noThings" : "thingsLater")}</p> : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {things.map(({ id, name, type }) => <li key={id}><Link href={`/graph/${datasetId}/${encodeURIComponent(id)}`} className="flex min-h-11 items-center gap-3 px-3 py-2 text-control"><span className="min-w-0 flex-1 break-words font-medium">{name}</span><span className="text-caption text-muted">{type}</span></Link></li>)}
        </ul>
      )}
      {thingCount > things.length && <p className="text-caption text-muted">{t("moreThings", { count: thingCount - things.length })}</p>}
    </section>
  );
}
