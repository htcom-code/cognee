import { Avatar, Badge, Button, Checkbox, Dialog, Loading, Notice, Select, Textarea } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import type { MemberLevel } from "../members/types";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useTeamNames } from "../shell/team-names";
import { useAgo, useFresh } from "../shell/time";
import { ManageAccount } from "./ManageAccount";
import type { AccountRow, Accounts, AccountsAnswer, AccountsProblem, AccountsServer } from "./types";

type Told = { text: string; next?: "share" | "team" };
type What = "approve" | "reject" | "manage";

/** For an administrator of the server: those who wait first, then everybody. */
export function AccountsPage({ server }: { server: AccountsServer }) {
  const t = useTranslations("accounts"), tStart = useTranslations("start"), tRecords = useTranslations("records");
  const { Link, account: you, teams: yourTeams } = useApp();
  const { answer, retry, look, show } = useAnswer(() => server.list(), "accounts");
  const [open, setOpen] = useState<{ id: string; what: What } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountsProblem | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  useFresh(look);
  const named = useTeamNames(answer?.ok ? answer.value.teams : []);
  if (answer && !answer.ok) return <><h1 className="mb-4 text-title">{t("title")}</h1><Notice tone="danger" action={<Button onClick={retry}>{tStart("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice></>;
  if (!answer) return <Loading>{t("loading")}</Loading>;
  const { accounts, teams, datasetsWithoutTeam } = answer.value;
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
  const start = (id: string, what: What) => { setProblem(null); setTold(null); setOpen({ id, what }); };

  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-title">{t("title")}</h1><div className="flex flex-wrap gap-2"><Link href="/settings/accounts/system" className={linkButton(false)}>{t("systemAccounts")}</Link><Link href="/settings/records" className={linkButton(false)}>{tRecords("tabs.audit")}</Link></div></div>
      {told && (
        <Notice tone="success" action={told.next && yourTeams.length > 0 && <Link href={told.next === "share" ? "/team/datasets" : "/team/members"} className={linkButton(false)}>{t(told.next === "share" ? "nextShare" : "nextTeam")}</Link>}>{told.text}</Notice>
      )}
      {datasetsWithoutTeam > 0 && <Notice tone="warning">{t("datasetsWithoutTeam", { count: datasetsWithoutTeam })}</Notice>}
      <section className="grid gap-2">
        <h2 className="text-heading">{t("waiting", { count: waiting.length })}</h2>
        {waiting.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-8 text-control text-muted">{t("nobodyWaits")}</p> : (
          <ul aria-label={t("waiting", { count: waiting.length })} className="divide-y divide-line rounded-card border border-line bg-surface">
            {waiting.map((account) => (
              <li key={account.id} className="grid gap-4 p-4">
                <WaitingRow account={account} teams={teams} closed={open?.id !== account.id || open.what !== "reject"} onChoose={(what) => start(account.id, what)} />
                {open?.id === account.id && open.what === "reject" && <Reject account={account} busy={busy} problem={problem} onClose={() => setOpen(null)} onDo={(reason) => void decide({ text: t("rejected", { email: account.email }) }, () => server.reject(account.id, reason))} />}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="grid gap-2">
        <h2 className="text-heading">{t("all")}</h2>
        <ul aria-label={t("all")} className="divide-y divide-line rounded-card border border-line bg-surface">
          {others.map(({ id, email, state, teams: its, reason, isAdministrator }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
              <Avatar kind="person" name={email} />
              <span className="min-w-0 flex-1 basis-52"><span className="flex flex-wrap items-center gap-x-2"><span className="min-w-0 break-words text-control font-medium">{email}</span>{isAdministrator && <Badge>{t("administrator")}</Badge>}</span>
                <span className="block break-words text-caption text-muted">{state === "approved" ? (its.length ? its.map(named).join(", ") : t("inNoTeam")) : state === "blocked" ? t("switchedOff") : reason ?? t("noReason")}</span></span>
              {state !== "approved" && <Badge tone="danger">{t(`states.${state}`)}</Badge>}
              {state === "rejected" && <Button aria-label={t("approveNamed", { email })} onClick={() => start(id, "approve")}>{t("approve")}</Button>}
              {state === "approved" && <span className="flex flex-wrap gap-2 max-sm:pl-12">{its.length === 0 && <Button aria-label={t("addToTeamNamed", { email })} onClick={() => start(id, "approve")}>{t("addToTeam")}</Button>}<Button aria-label={t("manageNamed", { email })} onClick={() => start(id, "manage")}>{t("manage")}</Button></span>}
            </li>
          ))}
        </ul>
      </section>
      {chosen && open?.what === "approve" && (
        <Approve key={chosen.id} account={chosen} teams={teams} busy={busy} problem={problem} onClose={() => setOpen(null)}
          onDo={(into) => void decide(into.size > 0 ? { text: t("approvedInto", { email: chosen.email, teams: teams.filter(({ id }) => into.has(id)).map(named).join(", ") }), next: "share" } : chosen.teams.length > 0 ? { text: t("approvedAgain", { email: chosen.email, teams: chosen.teams.map(named).join(", ") }) } : { text: t("approvedNoTeam", { email: chosen.email }), next: "team" }, () => server.approve(chosen.id, [...into].map(([teamId, level]) => ({ teamId, level }))))} />
      )}
      {chosen && open?.what === "manage" && (
        <ManageAccount key={chosen.id} account={chosen} isYou={chosen.email === you.email} isLast={chosen.isAdministrator && accounts.filter(({ isAdministrator, state }) => isAdministrator && state === "approved").length === 1} busy={busy} problem={problem} onClose={() => setOpen(null)}
          onBlock={(reason) => void decide({ text: t("blocked", { email: chosen.email }) }, () => server.block(chosen.id, reason))}
          onAdministrator={(on) => void decide({ text: t(on ? "named" : "unnamed", { email: chosen.email }) }, () => server.setAdministrator(chosen.id, on))} />
      )}
    </div>
  );
}

function WaitingRow({ account, teams, closed, onChoose }: { account: AccountRow; teams: Accounts["teams"]; closed: boolean; onChoose: (what: "approve" | "reject") => void }) {
  const t = useTranslations("accounts");
  const ago = useAgo(), named = useTeamNames(teams);
  const wanted = teams.filter(({ id }) => account.wantedTeamIds.includes(id)).map(named).join(", ");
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
  const t = useTranslations("accounts"), level = useTranslations("team"), named = useTeamNames(teams);
  const already = account.state === "approved";
  // Somebody who was blocked has kept the places in teams.
  const has = account.teams.map(named).join(", ");
  const others = teams.filter(({ id }) => !account.teams.some((one) => one.id === id));
  const [into, setInto] = useState<ReadonlyMap<string, MemberLevel>>(new Map(account.wantedTeamIds.filter((id) => others.some((one) => one.id === id)).map((id) => [id, "read"])));
  const set = (id: string, next: MemberLevel | null) => { const all = new Map(into); if (next) all.set(id, next); else all.delete(id); setInto(all); };
  const levels = (admins: boolean) => (["read", "write", "admin"] as const).filter((value) => value !== "admin" || admins).map((value) => ({ value: value as MemberLevel, label: level(`levels.${value}`), note: level(`levelNotes.${value}`) }));
  const noAdmins = teams.filter(({ id, mayMakeAdmins }) => into.has(id) && !mayMakeAdmins).map(named);
  return (
    <Dialog title={t(already ? "addToTeamNamed" : "approveNamed", { email: account.email })} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={already && into.size === 0} onClick={() => onDo(into)}>{t(into.size === 0 ? (has ? "approve" : "approveOnly") : already ? "addToTeam" : "approveInto", { count: into.size })}</Button></>}>
      <div className="grid gap-4">
        {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
        <div><h3 className="text-control font-semibold">{t("whichTeams")}</h3><p className="text-control text-muted">{t("whichTeamsNote")}</p>{has && <p className="mt-2 text-control">{t("hasTeams", { teams: has })}</p>}</div>
        {others.length === 0 ? <p className="text-control text-muted">{t(teams.length === 0 ? "noTeams" : "noOtherTeams")}</p> : <ul aria-label={t("whichTeams")} className="rounded-card border border-line p-1">
          {others.map(({ mayMakeAdmins, ...team }) => ({ ...team, mayMakeAdmins, name: named(team) })).map(({ id, name, mayMakeAdmins }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-2 rounded-control px-2">
              <label className="flex min-h-12 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3 py-1.5">
                <Checkbox aria-label={name} checked={into.has(id)} onCheckedChange={(on) => set(id, on === true ? "read" : null)} />
                <span className="min-w-0"><span className="block break-words text-control font-medium">{name}</span>{account.wantedTeamIds.includes(id) && <span className="block text-caption text-muted">{t("wanted")}</span>}</span>
              </label>
              {into.has(id) && <Select quiet aria-label={t("levelIn", { team: name })} value={into.get(id)!} options={levels(mayMakeAdmins)} onChange={(next) => set(id, next)} />}
            </li>
          ))}
        </ul>}
        {noAdmins.length > 0 && <p className="text-caption text-muted">{t("noAdmins", { teams: noAdmins.join(", ") })}</p>}
        {into.size === 0 && !already && !has && <Notice tone="warning">{t("noTeamYet")}</Notice>}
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
