import { Button, Notice, Select, Textarea } from "@cognee-ui/core";
import { CircleCheck, CircleX, Hourglass, Plug } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { Outside } from "../shell/Outside";
import { OwnToolsNotice } from "../team-settings/limits";
import { AccessCards, DaysSelect, Field, Problem, useChange } from "./parts";
import { useTeamNames } from "../shell/team-names";
import type { Access, Consent, ConsentServer } from "./types";

/** A tool has sent the browser here and waits for an answer. */
export function ConsentPage({ server }: { server: ConsentServer }) {
  const t = useTranslations("consent"), tList = useTranslations("connections");
  const { answer, retry } = useAnswer(() => server.load(), "consent");
  return (
    <Outside failed={answer && !answer.ok ? tList(`loadProblems.${answer.problem}`) : null} retry={retry} ready={!!answer?.ok}>
      {answer?.ok && <div className="mx-auto max-w-lg rounded-card border border-line bg-surface p-6 sm:p-8"><Ask consent={answer.value} server={server} title={t("title", { tool: answer.value.tool })} /></div>}
    </Outside>
  );
}

function Ask({ consent, server, title }: { consent: Consent; server: ConsentServer; title: string }) {
  const t = useTranslations("consent"), tList = useTranslations("connections");
  const { account, Link } = useApp();
  const { tool, returnsTo, teams, needsApproval } = consent;
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const [wanted, setAccess] = useState<Access>(consent.access);
  const [days, setDays] = useState(consent.days);
  const [purpose, setPurpose] = useState("");
  const [done, setDone] = useState<"connected" | "waiting" | "refused" | null>(null);
  const { busy, problem, run } = useChange();
  const named = useTeamNames(teams);
  const team = teams.find(({ id }) => id === teamId), most = consent.access === "write" && team?.mayWrite ? "write" : "read";
  const access = most === "read" ? "read" : wanted;
  if (done) {
    const { Icon, tone } = { connected: { Icon: CircleCheck, tone: "bg-success-soft text-success" }, waiting: { Icon: Hourglass, tone: "bg-warning-soft text-warning" }, refused: { Icon: CircleX, tone: "bg-sunken" } }[done];
    return (
      <div role="status">
        <span className={`mb-5 grid size-12 place-items-center rounded-full ${tone}`}><Icon aria-hidden className="size-5" /></span>
        <h1 className="text-title">{t(`${done}Title`, { tool })}</h1><p className="mt-2 text-body text-muted">{t(`${done}Note`)}</p>
        <p className="mt-6"><Link href="/connections" className={linkButton(false)}>{t("toConnections")}</Link></p>
      </div>
    );
  }
  return (
    <div className="grid gap-5">
      <div><span aria-hidden className="mb-4 grid size-12 place-items-center rounded-full bg-selected text-on-selected"><Plug className="size-5" /></span><h1 className="break-words text-title">{title}</h1><p className="mt-2 text-body text-muted">{t("note")}</p></div>
      <Notice tone="warning">{t("care")}</Notice>
      {teams.length === 0 ? <Notice tone="danger">{t("noTeam")}</Notice> : (
        <>
          <dl className="grid gap-3 text-control sm:grid-cols-2">
            <div><dt className="text-caption text-muted">{t("account")}</dt><dd className="break-words font-medium">{account.email}</dd></div>
            <div><dt className="text-caption text-muted">{t("returnsTo")}</dt><dd className="break-words font-medium">{returnsTo ?? t("thisComputer")}</dd></div>
          </dl>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5"><p className="text-control font-semibold">{tList("team")}</p><Select aria-label={tList("team")} className="w-full" value={teamId} onChange={setTeamId} options={teams.map((one) => ({ value: one.id, label: named(one) }))} /></div>
            <div className="grid gap-1.5"><p className="text-control font-semibold">{tList("expiry")}</p><DaysSelect value={days} most={consent.days} onChange={(next) => setDays(next as number)} /></div>
          </div>
          {team && <OwnToolsNotice team={team} />}
          <div className="grid gap-1.5"><p className="text-control font-semibold">{tList("access")}</p><AccessCards value={access} most={most} onChange={setAccess} />{consent.access === "write" && most === "read" && <p className="text-caption text-muted">{tList("onlyRead")}</p>}</div>
          {needsApproval && <><Notice tone="info">{tList("needsApproval")}</Notice><Field label={tList("purpose")}>{(id) => <Textarea id={id} rows={2} value={purpose} onChange={(event) => setPurpose(event.target.value)} />}</Field></>}
        </>
      )}
      <Problem problem={problem} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} className="flex-1" onClick={() => void run(() => server.refuse(), () => setDone("refused"))}>{t("refuse")}</Button>
        {teams.length > 0 && <Button variant="primary" busy={busy} className="flex-1" disabled={needsApproval && !purpose.trim()} onClick={() => void run(() => server.allow({ teamId, access, days, purpose: purpose.trim() || null }), setDone)}>{needsApproval ? tList("sendRequest") : t("allow")}</Button>}
      </div>
      <p className="text-caption text-muted">{t("endLater")}</p>
    </div>
  );
}
