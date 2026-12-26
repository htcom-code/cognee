import { Button, Loading, Notice } from "@cognee-ui/core";
import { useState } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import type { AccountEvent, AccountsProblem, AccountsServer } from "./types";

/** All requests and decisions about accounts and teams, the newest first. Nobody can change it. */
export function AccountsHistory({ server }: { server: AccountsServer }) {
  const t = useTranslations("accounts"), tStart = useTranslations("start"), level = useTranslations("team");
  const format = useFormatter();
  const { Link } = useApp();
  const { answer, retry } = useAnswer(() => server.history(0), "history");
  const [more, setMore] = useState<AccountEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountsProblem | null>(null);
  const first = answer?.ok ? answer.value.events : [];
  // Something new at the top moves the others down, so the same one may come twice.
  const events = [...first, ...more.filter(({ id }) => !first.some((one) => one.id === id))];

  async function next() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await server.history(first.length + more.length);
    setBusy(false);
    if (result.ok) setMore((all) => [...all, ...result.value.events.filter(({ id }) => !all.some((one) => one.id === id))]); else setProblem(result.problem);
  }
  const about = ({ userEmail, team, level: its }: AccountEvent) => [userEmail, team, its && (its === "off" || its === "default" ? t(`toolLevels.${its}`) : level(`levels.${its}`))].filter(Boolean).join(" · ");
  const by = ({ actorEmail, via }: AccountEvent) => (!actorEmail ? t("byServer") : t(via === "mcp" ? "byTool" : "by", { email: actorEmail }));

  return (
    <div className="mx-auto grid max-w-4xl gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-title">{t("history")}</h1><Link href="/settings/accounts" className={linkButton(false)}>{t("title")}</Link></div>
      <p className="text-control text-muted">{t("historyNote")}</p>
      {!answer ? <Loading>{t("loadingHistory")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{tStart("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice> : events.length === 0 ? <p className="text-control text-muted">{t("noHistory")}</p> : (
        <>
          <ol aria-label={t("history")} className="divide-y divide-line rounded-card border border-line bg-surface">
            {events.map((event) => (
              <li key={event.id} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0"><p className="text-control font-semibold">{t.has(`actions.${event.action}` as "actions.key_issued") ? t(`actions.${event.action}` as "actions.key_issued") : event.action}</p>
                  {about(event) && <p className="break-words text-control">{about(event)}</p>}{event.reason && <p className="break-words text-control text-muted">{event.reason}</p>}</div>
                <p className="min-w-0 break-words text-caption text-muted sm:text-right"><time dateTime={event.at} className="block">{format.dateTime(new Date(event.at), { dateStyle: "medium", timeStyle: "short" })}</time>{by(event)}</p>
              </li>
            ))}
          </ol>
          {problem && <Notice tone="danger">{t(`loadProblems.${problem}`)}</Notice>}
          {events.length < answer.value.total && <Button className="justify-self-center" busy={busy} onClick={() => void next()}>{t("older")}</Button>}
        </>
      )}
    </div>
  );
}
