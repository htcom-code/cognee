import { Badge, Button, cn, Loading, Notice } from "@cognee-ui/core";
import { useEffect, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import type { Page, RecordsAnswer, RecordsProblem } from "./types";

/** One line of a record, of whichever kind. */
export interface Entry { id: string; at: string; who: string; what: string; whom: string | null; team: string | null; more: string[]; failed?: string; action?: ReactNode }
export interface EntriesProps { label: string; entries: Entry[] }

/** Asks the server when the typing has stopped. */
export function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => { const timer = setTimeout(() => setSettled(text.trim()), 300); return () => clearTimeout(timer); }, [text]);
  return settled;
}

/** Page after page of the same question. Another question starts again. */
export function usePages<Row extends { id: string }, All extends Page<Row>>(ask: (after: string | null) => Promise<RecordsAnswer<All>>, key: string) {
  const { answer, retry } = useAnswer(() => ask(null), key);
  const [later, setLater] = useState<{ key: string; pages: All[] }>({ key, pages: [] });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<RecordsProblem | null>(null);
  const pages = answer?.ok ? [answer.value, ...(later.key === key ? later.pages : [])] : [];
  const rows = pages.flatMap((page) => page.rows);
  async function older() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const next = await ask(rows.at(-1)?.id ?? null);
    setBusy(false);
    if (next.ok) setLater((now) => ({ key, pages: [...(now.key === key ? now.pages : []), next.value] })); else setProblem(next.problem);
  }
  return { answer, retry, rows, hasMore: pages.at(-1)?.hasMore ?? false, busy, problem, older };
}

/** What stands around every record: loading, failing, nothing, more. */
export function Paged({ pages, empty, children }: { pages: ReturnType<typeof usePages<{ id: string }, Page<{ id: string }>>>; empty: string; children: ReactNode }) {
  const t = useTranslations("records");
  const { answer, retry, rows, hasMore, busy, problem, older } = pages;
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>;
  return (
    <div className="grid gap-4">
      {rows.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-8 text-control text-muted">{empty}</p> : children}
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {hasMore && <Button className="justify-self-center" busy={busy} onClick={() => void older()}>{t("older")}</Button>}
    </div>
  );
}

/** Day by day, one line after the other as it would be told. */
export function RecordLines({ label, entries }: EntriesProps) {
  const t = useTranslations("records"), format = useFormatter();
  const days = new Map<string, Entry[]>();
  for (const one of entries) { const day = format.dateTime(new Date(one.at), { dateStyle: "full" }); days.set(day, [...(days.get(day) ?? []), one]); }
  return (
    <div className="grid gap-5">
      {[...days].map(([day, all]) => (
        <section key={day} className="grid gap-2">
          <h2 className="text-control font-semibold text-muted">{day}</h2>
          <ol aria-label={`${label}, ${day}`} className="divide-y divide-line rounded-card border border-line bg-surface">
            {all.map((one) => (
              <li key={one.id} className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3">
                <time dateTime={one.at} className="w-20 shrink-0 text-control text-muted">{format.dateTime(new Date(one.at), { timeStyle: "short" })}</time>
                <div className="min-w-0 flex-1 basis-60">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-control font-medium"><span className="min-w-0 break-words">{one.what}</span>{one.failed && <Badge tone="danger">{t("failed")}</Badge>}</p>
                  {(one.whom || one.team) && <p className="break-words text-control">{[one.whom, one.team].filter(Boolean).join(" · ")}</p>}
                  {one.failed && <p className="break-words text-control text-danger">{one.failed}</p>}
                  <p className="break-words text-caption text-muted">{[one.who, ...one.more].join(" · ")}</p>
                </div>
                {one.action && <div className="self-center">{one.action}</div>}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** A table for looking down one column. A narrow window has no room for it and gets the lines. */
export function RecordTable({ label, entries }: EntriesProps) {
  const t = useTranslations("records"), format = useFormatter();
  const cell = "px-3 py-2.5 align-top break-words";
  return (
    <>
      <div className="xl:hidden"><RecordLines label={label} entries={entries} /></div>
      <div className="overflow-hidden rounded-card border border-line bg-surface max-xl:hidden">
        <table aria-label={label} className="w-full table-fixed text-left text-control">
          <thead className="border-b border-line bg-sunken text-caption text-muted"><tr>{(["at", "who", "what", "whom", "details"] as const).map((one) => <th key={one} scope="col" className={cn("px-3 py-2 font-semibold", one === "at" ? "w-40" : one === "what" ? "w-36" : one !== "details" && "w-52")}>{t(`columns.${one}`)}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {entries.map((one) => (
              <tr key={one.id}>
                <td className={`${cell} text-muted`}><time dateTime={one.at}>{format.dateTime(new Date(one.at), { dateStyle: "short", timeStyle: "short" })}</time></td>
                <td className={cell}>{one.who}</td><td className={`${cell} font-medium`}>{one.what}</td>
                <td className={cell}>{one.whom ?? "–"}{one.team && <span className="block text-muted">{one.team}</span>}</td>
                <td className={cell}>{one.failed && <span className="block text-danger">{one.failed}</span>}<span className="text-muted">{one.more.join(" · ")}</span>{one.action && <div className="mt-2">{one.action}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
