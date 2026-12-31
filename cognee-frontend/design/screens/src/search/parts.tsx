import { Button, Loading, Notice } from "@cognee-ui/core";
import { FileText, Waypoints } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { Markdown } from "../shell/Markdown";
import { CodePlaces, type CodeOf } from "./CodePlaces";
import type { SearchFound, Passage, SearchWay } from "./types";

export const Asked = ({ question }: { question: string }) => <p className="w-fit max-w-prose whitespace-pre-wrap break-words rounded-card bg-selected px-4 py-3 text-body text-on-selected">{question}</p>;

/** How much of what was found is there, when it is not all of it. */
export function cutOf({ way, passages, total, code }: SearchFound): { shown: number; total: number } | null {
  const shown = (way === "code" ? code?.places : passages)?.length ?? 0, all = way === "code" ? code?.total : way === "words" ? total : undefined;
  return all !== undefined && shown > 0 && all > shown ? { shown, total: all } : null;
}

/** A whole page of HTML is what a server on the way says when something is wrong. It is never the answer. */
export const isPage = (text: string) => /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(text);

/** The model of a small server may take a minute. What is there of the answer shows already. */
export function Waiting({ keeps, way, stage, answer, onStop }: { keeps: boolean; way: SearchWay; stage: "finding" | "answering" | null; answer: string; onStop: () => void }) {
  const t = useTranslations("search");
  return (
    <div className="grid gap-3">
      {answer.trim() && !isPage(answer) && <Markdown text={answer} under={2} breaks className="rounded-card border border-line bg-surface px-4 py-3" />}
      <div className="flex flex-wrap items-center gap-x-4"><Loading>{t(stage ?? (way === "answer" ? "waiting" : "finding"))}</Loading><Button onClick={onStop}>{t("stop")}</Button></div>
      {way === "answer" && <p className="text-caption text-muted">{t("takesTime")}{keeps && <> {t("staysKept")}</>}</p>}
    </div>
  );
}

export function Answered({ found, datasetId, children, onPassages, codeOf }: { found: SearchFound; /** What it wants to write belongs to the answer, and stands before where that comes from. */ children?: ReactNode; datasetId: string | null; /** Asks again for what was found alone. */ onPassages?: () => void; /** Opens a file of the code that was found. */ codeOf?: CodeOf }) {
  const t = useTranslations("search"), { way, answer, passages, partly, sourcesOff, code } = found, cut = cutOf(found);
  if (way === "code") return code ? <CodePlaces found={code} codeOf={codeOf} /> : <p className="text-control text-muted">{t("code.notKept")}</p>;
  if (way === "words" && passages?.length === 0) return <div className="grid gap-1 rounded-card border border-line bg-surface px-4 py-3"><p className="text-body">{t("nothingWords")}</p><p className="text-control text-muted">{t("nothingWordsNote")}</p></div>;
  if (way !== "answer") return !passages?.length ? <p className="text-control text-muted">{t(passages ? "nothing" : "notKept")}</p> : (
    <section aria-label={t("found")} className="grid gap-3"><div><h2 className="text-control font-semibold">{cut ? t("foundOf", cut) : t("foundCount", { count: passages.length })}</h2>{cut && <p className="text-caption text-muted">{t("foundOfNote")}</p>}</div><ol className="grid gap-3">{passages.map((one, at) => <li key={at} className="grid min-w-0 gap-1 rounded-card border border-line bg-surface px-4 py-3"><From of={one} datasetId={datasetId} /><p className="max-w-prose whitespace-pre-wrap break-words text-control">{one.text}</p></li>)}</ol></section>
  );
  if (answer !== null && isPage(answer)) return <Notice tone="danger">{t("problems.noAnswer")}</Notice>;
  if (!answer?.trim() && !children) return <div className="grid justify-items-start gap-2 rounded-card border border-line bg-surface px-4 py-3"><p className="text-body">{t("nothing")}</p><p className="text-control text-muted">{t("nothingNote")}</p>{onPassages && !!passages?.length && <Button onClick={onPassages}>{t("passagesInstead")}</Button>}</div>;
  return (
    <div className="grid min-w-0 gap-3">
      {answer?.trim() && <Markdown text={answer} under={2} breaks className="rounded-card border border-line bg-surface px-4 py-3" />}
      {children}
      {partly && <p className="text-control text-muted">{t("partly")}</p>}
      {!sourcesOff && (passages && passages.length > 0 ? <Sources passages={passages} datasetId={datasetId} /> : <p className="text-control text-muted">{t(passages ? "noSources" : "notKept")}</p>)}
    </div>
  );
}

/** The documents an answer comes from, each once, with the places that were read folded below it. */
function Sources({ passages, datasetId }: { passages: Passage[]; datasetId: string | null }) {
  const t = useTranslations("search"), groups = new Map<string, Passage[]>();
  for (const one of passages) { const key = one.document?.id ?? ""; groups.set(key, [...(groups.get(key) ?? []), one]); }
  return (
    <section aria-label={t("sources")} className="grid gap-1"><h2 className="text-control font-semibold">{t("sources")}</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{[...groups].map(([id, same]) => (
        <li key={id} className="px-4 py-1"><From of={same[0]} datasetId={datasetId} />
          <details><summary className="min-h-11 cursor-pointer content-center text-caption text-muted">{t("places", { count: same.length })}</summary><ul className="grid gap-3 pb-3">{same.map((one, at) => <li key={at} className="max-w-prose whitespace-pre-wrap break-words border-l-2 border-line-strong pl-3 text-control">{one.text}</li>)}</ul></details>
        </li>
      ))}</ul>
    </section>
  );
}

function From({ of: { document }, datasetId }: { of: Passage; datasetId: string | null }) {
  const t = useTranslations("search"), { Link } = useApp(), look = "flex min-h-11 w-fit items-center gap-2 text-control font-semibold";
  if (!document) return datasetId ? <Link href={`/graph/${datasetId}`} className={`${look} text-primary`}><Waypoints aria-hidden className="size-4 shrink-0" />{t("fromGraph")}</Link> : <p className={look}><Waypoints aria-hidden className="size-4 shrink-0" />{t("fromGraph")}</p>;
  const name = <><FileText aria-hidden className="size-4 shrink-0" /><span className="min-w-0 break-words">{document.name}</span></>;
  return datasetId ? <Link href={`/datasets/${datasetId}/documents/${document.id}`} className={`${look} text-primary`}>{name}</Link> : <p className={look}>{name}</p>;
}
