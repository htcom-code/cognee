import { Badge, Button, Input, Loading, Notice, SearchInput, Select } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { useAgo } from "../shell/time";
import { Paged, usePages, useSettled } from "./parts";
import { isCallId, type Keep, type Keeping, type LogLevel, type LogLine, type LogServer, type Page, type RecordsProblem } from "./types";

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function ServerLog({ server, look }: { server: LogServer; look: string }) {
  const t = useTranslations("records"), format = useFormatter();
  const [day, setDay] = useState(today), [level, setLevel] = useState<LogLevel>("info"), [text, setText] = useState(look);
  const wanted = useSettled(text).trim(), byCall = isCallId(wanted);
  const pages = usePages<LogLine, Page<LogLine>>((after) => server.lines({ day, level, text: wanted, after }), `${byCall ? "" : day} ${level} ${wanted}`);
  return (
    <div className="grid gap-4">
      <p className="max-w-prose text-control text-muted">{t("logNote")}</p>
      <div className="flex flex-wrap gap-2">
        {!byCall && <Input type="date" aria-label={t("day")} className="w-44" max={today()} value={day} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} />}
        <Select aria-label={t("level")} value={level} onChange={setLevel} options={(["error", "warning", "info", "debug"] as const).map((value) => ({ value, label: t(`atLeast.${value}`) }))} />
        <SearchInput aria-label={t("logText")} placeholder={t("logText")} className="min-w-0 flex-1 basis-56" value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <p role="status" className="text-control text-muted empty:hidden">{byCall && t("allDays")}</p>
      <Paged pages={pages} empty={t(byCall ? "noCallLines" : "noLines")}>
        <ol aria-label={t("tabs.log")} className="divide-y divide-line rounded-card border border-line bg-surface">
          {pages.rows.map((line) => (
            <li key={line.id} className="grid gap-1 px-4 py-2.5">
              <p className="flex flex-wrap items-center gap-2 text-caption text-muted"><time dateTime={line.at}>{format.dateTime(new Date(line.at), byCall ? { dateStyle: "medium", timeStyle: "medium" } : { timeStyle: "medium" })}</time><Badge tone={line.level === "error" ? "danger" : line.level === "warning" ? "warning" : "plain"}>{t(`levels.${line.level}`)}</Badge><span className="min-w-0 break-all">{line.source}</span></p>
              <p className="whitespace-pre-wrap break-words font-mono text-caption">{line.text}</p>
              {line.cut && <p className="text-caption text-muted">{t("cut")}</p>}
            </li>
          ))}
        </ol>
      </Paged>
    </div>
  );
}

const DAYS = [null, 365, 180, 90, 30, 7, 0] as const;
type Both = Pick<Keeping, "log" | "calls">;
/** Whether the first keeps less than the second. */
const shorter = (next: Keep, now: Keep) => next !== null && (now === null || next < now);

export function KeepingForm({ server }: { server: LogServer }) {
  const t = useTranslations("records");
  const { answer, retry, show } = useAnswer(() => server.keeping(), "keeping");
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>;
  return <Form saved={answer.value} server={server} onSaved={(value) => show({ ok: true, value })} />;
}

function Form({ saved, server, onSaved }: { saved: Keeping; server: LogServer; onSaved: (keeping: Keeping) => void }) {
  const t = useTranslations("records"), ago = useAgo(), id = useId();
  const [keep, setKeep] = useState<Both>({ log: saved.log, calls: saved.calls });
  const [busy, setBusy] = useState(false), [told, setTold] = useState<RecordsProblem | "saved" | null>(null);
  const [gone, setGone] = useState<{ calls: number; logDays: number } | null>(null);
  const same = keep.log === saved.log && keep.calls === saved.calls;
  async function save(asked: boolean) {
    if (busy) return;
    setBusy(true);
    setTold(null);
    if (!asked && (shorter(keep.log, saved.log) || shorter(keep.calls, saved.calls))) {
      const would = await server.wouldDelete(keep);
      setBusy(false);
      if (!would.ok) return setTold(would.problem);
      if (would.value.calls || would.value.logDays) return setGone(would.value);
      return save(true);
    }
    const answer = await server.keep(keep);
    setBusy(false);
    setGone(null);
    if (answer.ok) onSaved(answer.value);
    setTold(answer.ok ? "saved" : answer.problem);
  }
  return (
    <div className="grid max-w-2xl gap-5 rounded-card border border-line bg-surface p-5">
      <p className="text-control text-muted">{t("keepNote")}</p>
      {(["log", "calls"] as const).map((one) => (
        <div key={one} className="flex flex-wrap items-center gap-x-6 gap-y-2"><div className="min-w-0 flex-1 basis-60"><p id={`${id}${one}`} className="text-control font-semibold">{t(`keep.${one}`)}</p><p className="text-caption text-muted">{t(`keep.${one}Note`)}</p></div>
          <Select aria-label={t(`keep.${one}`)} disabled={!!gone} value={String(keep[one])} onChange={(value) => { setTold(null); setKeep({ ...keep, [one]: value === "null" ? null : Number(value) }); }} options={[...new Set<Keep>([...DAYS, saved[one]])].map((days) => ({ value: String(days), label: days === null ? t("keep.always") : days === 0 ? t("keep.never") : t("keep.days", { count: days }) }))} /></div>
      ))}
      <p className="border-t border-line pt-4 text-control"><strong className="font-semibold">{t("tabs.audit")}</strong>: {t("keep.audit")}</p>
      {told && <Notice tone={told === "saved" ? "success" : "danger"}>{told === "saved" ? t("keep.saved") : t(`problems.${told}`)}</Notice>}
      {gone ? (
        <div role="group" aria-label={t("keep.question")} className="grid gap-3 rounded-card bg-sunken p-4 text-control"><p className="font-semibold">{t("keep.question")}</p><p>{[gone.calls > 0 && t("keep.goneCalls", { count: gone.calls }), gone.logDays > 0 && t("keep.goneLog", { count: gone.logDays })].filter(Boolean).join(" ")} {t("keep.noReturn")}</p><div className="flex flex-wrap gap-2"><Button onClick={() => setGone(null)}>{t("keep.back")}</Button><Button variant="danger" busy={busy} onClick={() => void save(true)}>{t("keep.delete")}</Button></div></div>
      ) : <div className="flex flex-wrap items-center gap-3"><Button variant="primary" busy={busy} disabled={same} onClick={() => void save(false)}>{t("save")}</Button>{saved.changed && <p className="text-caption text-muted">{t("changed", { email: saved.changed.byEmail, time: ago(saved.changed.at) })}</p>}</div>}
    </div>
  );
}
