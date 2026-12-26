import { Avatar, Badge, Button, Checkbox, Dialog, Loading, Notice, Select, Textarea } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import type { MemberLevel } from "../members/types";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useAgo, useFresh } from "../shell/time";
import type { AccountRow, Accounts, AccountsAnswer, AccountsProblem, AccountsServer } from "./types";

type Told = { email: string; teams: string[]; in: boolean };

/** For an administrator of the server: those who wait first, then everybody. */
export function AccountsPage({ server }: { server: AccountsServer }) {
  const t = useTranslations("accounts"), tStart = useTranslations("start");
  const { Link } = useApp();
  const { answer, retry, look, show } = useAnswer(() => server.list(), "accounts");
  const [open, setOpen] = useState<{ id: string; what: "approve" | "reject" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountsProblem | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  useFresh(look);
  if (answer && !answer.ok) return <><h1 className="mb-4 text-title">{t("title")}</h1><Notice tone="danger" action={<Button onClick={retry}>{tStart("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice></>;
  if (!answer) return <Loading>{t("loading")}</Loading>;
  const { accounts, teams } = answer.value;
  const waiting = accounts.filter(({ state }) => state === "waiting"), others = accounts.filter(({ state }) => state !== "waiting");
  const chosen = accounts.find(({ id }) => id === open?.id);

  async function decide(after: Told, ask: () => Promise<AccountsAnswer>) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await ask();
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    setTold(after);
    setOpen(null);
    show(result);
  }
  const start = (id: string, what: "approve" | "reject") => { setProblem(null); setTold(null); setOpen({ id, what }); };

  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <h1 className="text-title">{t("title")}</h1>
      {told && (
        <Notice tone="success" action={told.in && <Link href={told.teams.length > 0 ? "/team/datasets" : "/team/members"} className={linkButton(false)}>{t(told.teams.length > 0 ? "nextShare" : "nextTeam")}</Link>}>
          {!told.in ? t("rejected", { email: told.email }) : told.teams.length > 0 ? t("approvedInto", { email: told.email, teams: told.teams.join(", ") }) : t("approvedNoTeam", { email: told.email })}
        </Notice>
      )}
      <section className="grid gap-2">
        <h2 className="text-heading">{t("waiting", { count: waiting.length })}</h2>
        {waiting.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-8 text-control text-muted">{t("nobodyWaits")}</p> : (
          <ul aria-label={t("waiting", { count: waiting.length })} className="divide-y divide-line rounded-card border border-line bg-surface">
            {waiting.map((account) => (
              <li key={account.id} className="grid gap-4 p-4">
                <WaitingRow account={account} teams={teams} closed={open?.id !== account.id || open.what !== "reject"} onChoose={(what) => start(account.id, what)} />
                {open?.id === account.id && open.what === "reject" && <Reject account={account} busy={busy} problem={problem} onClose={() => setOpen(null)} onDo={(reason) => void decide({ email: account.email, teams: [], in: false }, () => server.reject(account.id, reason))} />}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="grid gap-2">
        <h2 className="text-heading">{t("all")}</h2>
        <ul aria-label={t("all")} className="divide-y divide-line rounded-card border border-line bg-surface">
          {others.map(({ id, email, state, teams: its, reason }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
              <Avatar kind="person" name={email} />
              <span className="min-w-0 flex-1 basis-52"><span className="block break-words text-control font-medium">{email}</span>
                <span className="block break-words text-caption text-muted">{state === "approved" ? (its.length ? its.map(({ name }) => name).join(", ") : t("inNoTeam")) : reason ?? t(`states.${state}`)}</span></span>
              {state === "approved" ? its.length === 0 && <Button aria-label={t("addToTeamNamed", { email })} onClick={() => start(id, "approve")}>{t("addToTeam")}</Button> : <><Badge tone="danger">{t(`states.${state}`)}</Badge><Button aria-label={t("approveNamed", { email })} onClick={() => start(id, "approve")}>{t("approve")}</Button></>}
            </li>
          ))}
        </ul>
      </section>
      {chosen && open?.what === "approve" && (
        <Approve key={chosen.id} account={chosen} teams={teams} busy={busy} problem={problem} onClose={() => setOpen(null)}
          onDo={(into) => void decide({ email: chosen.email, teams: teams.filter(({ id }) => into.has(id)).map(({ name }) => name), in: true }, () => server.approve(chosen.id, [...into].map(([teamId, level]) => ({ teamId, level }))))} />
      )}
    </div>
  );
}

function WaitingRow({ account, teams, closed, onChoose }: { account: AccountRow; teams: Accounts["teams"]; closed: boolean; onChoose: (what: "approve" | "reject") => void }) {
  const t = useTranslations("accounts");
  const ago = useAgo();
  const wanted = teams.filter(({ id }) => account.wantedTeamIds.includes(id)).map(({ name }) => name).join(", ");
  return (
    <div className="flex flex-wrap items-start gap-3">
      <Avatar kind="person" name={account.email} />
      <div className="min-w-0 flex-1 basis-60">
        <p className="break-words text-control font-semibold">{account.email}</p>
        <p className="text-caption text-muted">{[t("askedAt", { time: ago(account.since) }), wanted && t("wants", { teams: wanted })].filter(Boolean).join(" · ")}</p>
        {account.message && <p className="mt-2 max-w-prose break-words border-l-2 border-line-strong pl-3 text-control text-muted">{account.message}</p>}
      </div>
      {closed && <span className="flex gap-2 max-sm:pl-12"><Button aria-label={t("rejectNamed", { email: account.email })} onClick={() => onChoose("reject")}>{t("reject")}</Button><Button variant="primary" aria-label={t("approveNamed", { email: account.email })} onClick={() => onChoose("approve")}>{t("approve")}</Button></span>}
    </div>
  );
}

/** The teams and what the person may do in each, in the same step as the approval. */
function Approve({ account, teams, busy, problem, onClose, onDo }: { account: AccountRow; teams: Accounts["teams"]; busy: boolean; problem: AccountsProblem | null; onClose: () => void; onDo: (into: ReadonlyMap<string, MemberLevel>) => void }) {
  const t = useTranslations("accounts"), level = useTranslations("team");
  const already = account.state === "approved";
  const [into, setInto] = useState<ReadonlyMap<string, MemberLevel>>(new Map(account.wantedTeamIds.map((id) => [id, "read"])));
  const set = (id: string, next: MemberLevel | null) => { const all = new Map(into); if (next) all.set(id, next); else all.delete(id); setInto(all); };
  const levels = (admins: boolean) => (["read", "write", "admin"] as const).filter((value) => value !== "admin" || admins).map((value) => ({ value: value as MemberLevel, label: level(`levels.${value}`), note: level(`levelNotes.${value}`) }));
  const noAdmins = teams.filter(({ id, mayMakeAdmins }) => into.has(id) && !mayMakeAdmins).map(({ name }) => name);
  return (
    <Dialog title={t(already ? "addToTeamNamed" : "approveNamed", { email: account.email })} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={already && into.size === 0} onClick={() => onDo(into)}>{t(into.size === 0 ? "approveOnly" : already ? "addToTeam" : "approveInto", { count: into.size })}</Button></>}>
      <div className="grid gap-4">
        {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
        <div><h3 className="text-control font-semibold">{t("whichTeams")}</h3><p className="text-control text-muted">{t("whichTeamsNote")}</p></div>
        <ul aria-label={t("whichTeams")} className="rounded-card border border-line p-1">
          {teams.map(({ id, name, mayMakeAdmins }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-2 rounded-control px-2">
              <label className="flex min-h-12 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3 py-1.5">
                <Checkbox aria-label={name} checked={into.has(id)} onCheckedChange={(on) => set(id, on === true ? "read" : null)} />
                <span className="min-w-0"><span className="block break-words text-control font-medium">{name}</span>{account.wantedTeamIds.includes(id) && <span className="block text-caption text-muted">{t("wanted")}</span>}</span>
              </label>
              {into.has(id) && <Select quiet aria-label={t("levelIn", { team: name })} value={into.get(id)!} options={levels(mayMakeAdmins)} onChange={(next) => set(id, next)} />}
            </li>
          ))}
        </ul>
        {noAdmins.length > 0 && <p className="text-caption text-muted">{t("noAdmins", { teams: noAdmins.join(", ") })}</p>}
        {into.size === 0 && !already && <Notice tone="warning">{t("noTeamYet")}</Notice>}
      </div>
    </Dialog>
  );
}

function Reject({ account, busy, problem, onClose, onDo }: { account: AccountRow; busy: boolean; problem: AccountsProblem | null; onClose: () => void; onDo: (reason: string | null) => void }) {
  const t = useTranslations("accounts");
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <div role="group" aria-label={t("rejectNamed", { email: account.email })} className="grid gap-3 rounded-card border border-line bg-background p-4">
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      <label htmlFor={id} className="text-control font-semibold">{t("reason")}</label>
      <Textarea id={id} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
      <div className="flex justify-end gap-2"><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => onDo(reason.trim() || null)}>{t("reject")}</Button></div>
    </div>
  );
}
