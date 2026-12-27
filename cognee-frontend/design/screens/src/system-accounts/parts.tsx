import { Badge, Button, Checkbox, ChoiceCards, Dialog, Input, Notice, Select } from "@cognee-ui/core";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useTeamNames, type NamedTeam } from "../shell/team-names";
import { useAgo } from "../shell/time";
import type { SystemAccount, SystemAccounts, SystemAccountsServer, SystemAnswer, SystemKey, SystemProblem } from "./types";

type Access = SystemAccount["access"];
export interface SystemProps {
  data: SystemAccounts; server: SystemAccountsServer; onChanged: (all: SystemAccounts) => void; onKey: (key: string) => void;
  /** The one that is open. Kept outside, so that a new one can be opened. */
  open: string | null; setOpen: (id: string | null) => void;
}

export function useSystemChange() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SystemProblem | null>(null);
  async function run<Value>(ask: () => Promise<SystemAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) done(answer.value); else setProblem(answer.problem);
  }
  return { busy, problem, run };
}

/** The most recent use of any of its keys. */
export function useSystemLine(teams: NamedTeam[]) {
  const t = useTranslations("system"), level = useTranslations("team.levels"), ago = useAgo(), named = useTeamNames(teams);
  return ({ team, access, keys }: SystemAccount) => {
    const last = keys.map(({ lastUsedAt }) => lastUsedAt).filter((one) => one !== null).sort().at(-1);
    return [team ? `${named(team)} · ${level(access)}` : null, t("keyCount", { count: keys.length }), keys.length > 0 && (last ? t("lastUsed", { time: ago(last) }) : t("neverUsed"))].filter(Boolean).join(" · ");
  };
}

export function SystemBadges({ account }: { account: SystemAccount }) {
  const t = useTranslations("system");
  return <>{account.isBlocked && <Badge tone="danger">{t("blocked")}</Badge>}{!account.team && <Badge tone="warning">{t("noTeam")}</Badge>}</>;
}

function Question({ title, note, confirm, busy, onKeep, onDo }: { title: string; note: string; confirm: string; busy: boolean; onKeep: () => void; onDo: () => void }) {
  const t = useTranslations("system");
  return <div role="group" aria-label={title} className="grid w-full gap-3 rounded-card bg-sunken p-4 text-control"><p className="font-semibold">{title}</p><p>{note}</p><div className="flex flex-wrap gap-2"><Button onClick={onKeep}>{t("keep")}</Button><Button variant="danger" busy={busy} onClick={onDo}>{confirm}</Button></div></div>;
}

/** Everything about one account. It stands in a dialog or beside a list. */
export function SystemDetails({ account, data, server, onChanged, onKey, onGone }: Pick<SystemProps, "data" | "server" | "onChanged" | "onKey"> & { account: SystemAccount; onGone: () => void }) {
  const t = useTranslations("system"), level = useTranslations("team.levels"), ago = useAgo();
  const { id, name, team } = account;
  const named = useTeamNames(data.teams);
  const [asking, setAsking] = useState<"block" | "remove" | SystemKey | null>(null);
  const [keyName, setKeyName] = useState("");
  const [teamId, setTeamId] = useState(data.teams[0]?.id ?? "");
  const { busy, problem, run } = useSystemChange();
  const change = (ask: () => Promise<SystemAnswer>) => void run(ask, (all) => { setAsking(null); onChanged(all); });
  const issue = (event: FormEvent) => { event.preventDefault(); void run(() => server.issueKey(id, keyName.trim() || null), ({ key, all }) => { setKeyName(""); onChanged(all); onKey(key); }); };
  const keep = () => setAsking(null);
  return (
    <div className="grid gap-6">
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {account.isBlocked && <Notice tone="danger" action={<Button busy={busy} onClick={() => change(() => server.setBlocked(id, false))}>{t("allow")}</Button>}>{t("blockedNote")}</Notice>}
      <section className="grid gap-3">
        <h3 className="text-control font-semibold">{t("mayTitle")}</h3>
        {team ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><p className="min-w-0 flex-1 basis-40 break-words text-control">{t("worksIn", { team: named(team) })}</p><Select aria-label={t("accessOf", { name })} value={account.access} disabled={busy} options={(["read", "write"] as const).map((value) => ({ value, label: level(value) }))} onChange={(access: Access) => change(() => server.change(id, { access }))} /></div>
        ) : (
          <div className="grid gap-3"><Notice tone="warning">{t("noTeamNote")}</Notice><div className="flex flex-wrap gap-2"><Select aria-label={t("team")} value={teamId} options={data.teams.map((one) => ({ value: one.id, label: named(one) }))} onChange={setTeamId} /><Button busy={busy} disabled={!teamId} onClick={() => change(() => server.change(id, { teamId }))}>{t("putIn")}</Button></div></div>
        )}
        {(["apiAccess", "renewsKeys"] as const).map((one) => (
          <label key={one} className="flex min-h-11 cursor-pointer items-start gap-3 py-1"><Checkbox aria-label={t(one)} className="mt-0.5" checked={account[one]} disabled={busy} onCheckedChange={(on) => change(() => server.change(id, { [one]: on === true }))} /><span className="min-w-0"><span className="block text-control font-medium">{t(one)}</span><span className="block text-caption text-muted">{t(`${one}Note`)}</span></span></label>
        ))}
      </section>
      <section className="grid gap-3">
        <h3 className="text-control font-semibold">{t("keys")}</h3>
        {account.keys.length === 0 ? <p className="text-control text-muted">{t("noKeys")}</p> : (
          <ul aria-label={t("keysOf", { name })} className="divide-y divide-line rounded-card border border-line">
            {account.keys.map((key) => (
              <li key={key.id} className="grid gap-3 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="min-w-0 flex-1 basis-44"><span className="block break-words text-control font-medium">{key.name ?? t("unnamedKey")} <span className="font-mono font-normal text-muted">{key.label}…</span></span><span className="block text-caption text-muted">{t("issued", { time: ago(key.createdAt) })} · {key.lastUsedAt ? t("lastUsed", { time: ago(key.lastUsedAt) }) : t("neverUsed")}</span></span>
                  {asking !== key && <Button aria-label={t("endNamed", { key: key.name ?? key.label })} onClick={() => setAsking(key)}>{t("end")}</Button>}
                </div>
                {asking === key && <Question title={t("endQuestion", { key: key.name ?? key.label })} note={t("endNote")} confirm={t("end")} busy={busy} onKeep={keep} onDo={() => change(() => server.endKey(id, key.id))} />}
              </li>
            ))}
          </ul>
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={issue}><div className="min-w-0 flex-1 basis-48"><Field label={t("keyName")}>{(field) => <Input id={field} maxLength={80} value={keyName} onChange={(event) => setKeyName(event.target.value)} />}</Field></div><Button type="submit" busy={busy}>{t("issue")}</Button></form>
      </section>
      <section className="grid gap-3 border-t border-line pt-5">
        {asking === "block" ? <Question title={t("blockQuestion", { name })} note={t("blockNote")} confirm={t("block")} busy={busy} onKeep={keep} onDo={() => change(() => server.setBlocked(id, true))} />
          : asking === "remove" ? <Question title={t("removeQuestion", { name })} note={t("removeNote")} confirm={t("remove")} busy={busy} onKeep={keep} onDo={() => void run(() => server.remove(id), (all) => { onGone(); onChanged(all); })} />
          : <div className="flex flex-wrap gap-2">{!account.isBlocked && <Button onClick={() => setAsking("block")}>{t("block")}…</Button>}<Button onClick={() => setAsking("remove")}>{t("remove")}…</Button></div>}
      </section>
    </div>
  );
}

export function CreateSystemAccount({ data, server, onCreated, onClose }: { data: SystemAccounts; server: SystemAccountsServer; onCreated: (id: string, all: SystemAccounts) => void; onClose: () => void }) {
  const t = useTranslations("system"), level = useTranslations("team.levels");
  const named = useTeamNames(data.teams);
  const [name, setName] = useState(""), [teamId, setTeamId] = useState(data.teams[0]?.id ?? ""), [access, setAccess] = useState<Access>("read");
  const { busy, problem, run } = useSystemChange();
  return (
    <Dialog title={t("create")} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!name.trim() || !teamId} onClick={() => void run(() => server.create({ name: name.trim(), teamId, access }), ({ id, all }) => onCreated(id, all))}>{t("createDo")}</Button></>}>
      <div className="grid gap-5">
        {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
        <Field label={t("name")} note={t("nameNote")}>{(id) => <Input id={id} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
        <div className="grid gap-1.5"><p className="text-control font-semibold">{t("team")}</p>{data.teams.length === 0 ? <Notice tone="warning">{t("noTeams")}</Notice> : <Select aria-label={t("team")} className="w-full" value={teamId} options={data.teams.map((one) => ({ value: one.id, label: named(one) }))} onChange={setTeamId} />}</div>
        <div className="grid gap-1.5"><p className="text-control font-semibold">{t("access")}</p><ChoiceCards<Access> aria-label={t("access")} className="sm:grid-cols-2" value={access} onChange={setAccess} options={(["read", "write"] as const).map((value) => ({ value, label: level(value), note: t(`accessNotes.${value}`) }))} /></div>
      </div>
    </Dialog>
  );
}
