import { Badge, Button, Checkbox } from "@cognee-ui/core";
import { useState } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useAgo } from "../shell/time";
import type { Failure, NotifyAnswer, NotifyEvent, NotifyProblem, NotifySettings, Way } from "./types";

const DECIDED: NotifyEvent[] = ["signUp", "joinRequest", "levelRequest", "datasetRequest", "connectionRequest", "sourceRequest"];
export interface NotifyProps { data: NotifySettings; busy: boolean; choose: (event: NotifyEvent, mail: boolean, to: string[]) => void; onAdd: () => void; onEdit: (way: Way) => void }

export function useNotifyChange() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<NotifyProblem | null>(null);
  async function run<Value>(ask: () => Promise<NotifyAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) done(answer.value); else setProblem(answer.problem);
  }
  return { busy, problem, run };
}

/** One box: does this message go this way. */
export function SendBox({ label, name, on, busy, onChange }: { label: string; name: string; on: boolean; busy: boolean; onChange: (on: boolean) => void }) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-control xl:min-h-9"><Checkbox aria-label={name} checked={on} disabled={busy} onCheckedChange={(next) => onChange(next === true)} />{label}</label>;
}

export function Failures({ failures, busy, onRetry }: { failures: Failure[]; busy: boolean; onRetry: (id: string) => void }) {
  const t = useTranslations("notify"), ago = useAgo(), format = useFormatter();
  if (failures.length === 0) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-heading">{t("failures")}</h2>
      <p className="text-control text-muted">{t("failuresNote")}</p>
      <ul aria-label={t("failures")} className="divide-y divide-line rounded-card border border-line bg-surface">
        {failures.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <span className="min-w-0 flex-1 basis-60"><span className="flex flex-wrap items-center gap-2 text-control font-medium">{t(`events.${one.event}`)} → {one.way ?? t("mail")}{!one.nextAt && <Badge tone="danger">{t("gaveUp")}</Badge>}</span><span className="block text-caption text-muted">{t(`failed.${one.problem}`)} · {ago(one.at)} · {t("tries", { count: one.tries })}{one.nextAt && ` · ${t("next", { time: format.dateTime(new Date(one.nextAt), { timeStyle: "short" }) })}`}</span></span>
            <Button aria-label={t("retryNamed", { event: t(`events.${one.event}`) })} disabled={busy} onClick={() => onRetry(one.id)}>{t("sendAgain")}</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The ways of a message with one more or one less. */
export const toggled = (to: string[], id: string, on: boolean) => (on ? [...to, id] : to.filter((one) => one !== id));
export const notifyGroups = (events: NotifySettings["events"]) => [{ id: "deciders" as const, events: events.filter(({ id }) => DECIDED.includes(id)) }, { id: "people" as const, events: events.filter(({ id }) => !DECIDED.includes(id)) }];
