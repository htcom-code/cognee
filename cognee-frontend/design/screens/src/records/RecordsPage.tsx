import { cn, SearchInput, Select } from "@cognee-ui/core";
import { useState, type ComponentType } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { providerName, useChange } from "./changes";
import { Paged, RecordTable, usePages, useSettled, type EntriesProps, type Entry } from "./parts";
import { KeepingForm, ServerLog } from "./ServerLog";
import type { ActivityServer, AuditKind, AuditRow, AuditServer, CallRow, Calls, CallSource, LogServer, Page } from "./types";

export const RECORD_TABS = ["audit", "log", "keeping"] as const;
export type RecordTab = (typeof RECORD_TABS)[number];
const KINDS: AuditKind[] = ["account", "team", "share", "key", "connection", "signIn", "setting"];

/** For administrators of the server. `look` is what to look for in the log, such as the id of a call that failed. */
export function RecordsPage({ audit, log, tab, look, List = RecordTable }: { audit: AuditServer; log: LogServer; tab: RecordTab; look: string; /** Another way to show the lines. */ List?: ComponentType<EntriesProps> }) {
  const t = useTranslations("records");
  const { Link } = useApp();
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-4 text-title">{t("title")}</h1>
      <nav aria-label={t("title")} className="mb-5 flex gap-1 border-b border-line">{RECORD_TABS.map((one) => <Link key={one} href={one === "audit" ? "/settings/records" : `/settings/records/${one}`} aria-current={one === tab ? "page" : undefined} className={cn("-mb-px flex min-h-11 items-center border-b-2 px-3 text-control", one === tab ? "border-primary font-semibold" : "border-transparent text-muted")}>{t(`tabs.${one}`)}</Link>)}</nav>
      {tab === "audit" ? <Audit server={audit} note={t("auditNote")} List={List} /> : tab === "log" ? <ServerLog server={log} look={look} /> : <KeepingForm server={log} />}
    </div>
  );
}

/** The same record with the rows of one team, for its owner and admins: a tab of the team. */
export function TeamRecord({ server, List = RecordTable }: { server: AuditServer; List?: ComponentType<EntriesProps> }) {
  const t = useTranslations("records");
  return <Audit server={server} note={t("teamNote")} List={List} />;
}

function Audit({ server, note, List }: { server: AuditServer; note: string; List: ComponentType<EntriesProps> }) {
  const t = useTranslations("records"), tAccounts = useTranslations("accounts"), level = useTranslations("team.levels");
  const [kind, setKind] = useState<AuditKind | "all">("all"), [account, setAccount] = useState("");
  const wanted = useSettled(account);
  const pages = usePages<AuditRow, Page<AuditRow>>((after) => server.rows({ kind: kind === "all" ? null : kind, account: wanted, after }), `${kind} ${wanted}`);
  const what = (action: string) => { const key = `actions.${action}`; return t.has(key as "actions.signed_in") ? t(key as "actions.signed_in") : tAccounts.has(key as "actions.key_issued") ? tAccounts(key as "actions.key_issued") : action; };
  const word = (value: string) => (value === "null" ? t("keep.always") : level.has(value as "read") ? level(value as "read") : tAccounts.has(`toolLevels.${value}` as "toolLevels.off") ? tAccounts(`toolLevels.${value}` as "toolLevels.off") : t.has(`reasons.${value}` as "reasons.wrong_password") ? t(`reasons.${value}` as "reasons.wrong_password") : value);
  const change = useChange();
  const detail = (of: AuditKind) => ([name, raw]: [string, string]) => {
    if (name === "of" && of === "key") return t("details.keyOf", { value: raw });
    if (name === "way") return raw === "password" ? t("byPassword") : t("details.way", { value: providerName(raw) });
    const value = word(raw); const key = `details.${name}` as "details.reason"; return t.has(key) ? t(key, { value }) : `${name}: ${value}`; };
  const entries = pages.rows.map(({ id, at, kind: of, actor, via, action, subject, team, details, changes = [] }): Entry => ({ id, at, who: actor ?? t("server"), what: what(action), whom: subject === "vector database" ? t("vectorDatabase") : subject, team, more: [...changes.map(change), ...Object.entries(details).map(detail(of)), ...(via === "mcp" || via === "api" ? [t(`via.${via}`)] : [])] }));
  return (
    <div className="grid gap-4">
      <p className="max-w-prose text-control text-muted">{note}</p>
      <div className="flex flex-wrap gap-2"><Select aria-label={t("kind")} value={kind} onChange={setKind} options={[{ value: "all" as const, label: t("allKinds") }, ...KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))]} /><SearchInput aria-label={t("account")} placeholder={t("account")} className="min-w-0 flex-1 basis-56 sm:max-w-xs" value={account} onChange={(event) => setAccount(event.target.value)} /></div>
      <Paged pages={pages} empty={t(kind !== "all" || wanted ? "noMatch" : "empty")}><List label={t("tabs.audit")} entries={entries} /></Paged>
    </div>
  );
}

/** What was done with the server, and why something failed. The server decides whose calls are here. */
export function ActivityPage({ server, administers, List = RecordTable }: { server: ActivityServer; administers: boolean; List?: ComponentType<EntriesProps> }) {
  const t = useTranslations("records"), format = useFormatter();
  const { Link } = useApp();
  const [days, setDays] = useState<"1" | "7" | "30" | "all">("7"), [source, setSource] = useState<CallSource | "all">("all"), [result, setResult] = useState<"all" | "failed">("all"), [person, setPerson] = useState("all");
  const pages = usePages<CallRow, Calls>((after) => server.calls({ days: days === "all" ? null : Number(days), source: source === "all" ? null : source, failed: result === "failed", personId: person === "all" ? null : person, after }), [days, source, result, person].join(" "));
  const people = pages.answer?.ok ? pages.answer.value.people : null;
  const what = (action: string) => { const key = `calls.${action}` as "calls.search"; return t.has(key) ? t(key) : action; };
  const entries = pages.rows.map((one): Entry => ({
    id: one.id, at: one.at, who: one.person ?? t("deletedAccount"), what: what(one.action), whom: [...one.datasets, ...(one.target ? [one.target] : [])].join(", ") || null, team: one.team,
    more: [t(`sources.${one.source}`), t("seconds", { time: format.number(one.durationMs / 1000, { maximumFractionDigits: 1 }) })],
    ...(one.problem && { failed: t(`callProblems.${one.problem}`), ...(administers && one.problem !== "unknown" && { action: <Link href={`/settings/records/log/${one.id}`} className={linkButton(false)}>{t("inLog")}</Link> }) }),
  }));
  return (
    <div className="mx-auto grid max-w-5xl gap-4">
      <div><h1 className="text-title">{t("activity")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t(people ? "activityTeam" : "activityOwn")}</p></div>
      <div className="flex flex-wrap gap-2">
        <Select aria-label={t("period")} value={days} onChange={setDays} options={(["1", "7", "30", "all"] as const).map((value) => ({ value, label: t(`periods.${value}`) }))} />
        <Select aria-label={t("result")} value={result} onChange={setResult} options={(["all", "failed"] as const).map((value) => ({ value, label: t(`results.${value}`) }))} />
        <Select aria-label={t("source")} value={source} onChange={setSource} options={(["all", "web", "mcp", "api"] as const).map((value) => ({ value, label: value === "all" ? t("allSources") : t(`sources.${value}`) }))} />
        {people && <Select aria-label={t("person")} value={person} onChange={setPerson} options={[{ value: "all", label: t("everyone") }, ...people.map(({ id, email }) => ({ value: id, label: email }))]} />}
      </div>
      <Paged pages={pages} empty={t("noCalls")}><List label={t("activity")} entries={entries} /></Paged>
    </div>
  );
}
