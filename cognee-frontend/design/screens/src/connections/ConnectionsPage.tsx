import { Badge, Button, Checkbox, cn, Loading, Notice, SearchInput, Textarea } from "@cognee-ui/core";
import { Plus } from "lucide-react";
import { useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { useApp, useAnswer } from "../shell/context";
import { useTeamNames } from "../shell/team-names";
import { useFresh } from "../shell/time";
import { OwnToolsNotice } from "../team-settings/limits";
import { ConnectionTable } from "./ConnectionTable";
import { HowToConnect } from "./HowToConnect";
import { AccessCards, AddDialog, DaysSelect, EndDialog, Field, KeyOnce, ManageDialog, OwnRequests, Problem, useChange, useName, useWanted, useWhen, type ListProps } from "./parts";
import type { ConnectionRequest, Connections, ConnectionsServer, ConnectionTerms, Method } from "./types";

export const CONNECTION_TABS = ["mine", "tools", "everybody", "methods"] as const;
export type ConnectionTab = (typeof CONNECTION_TABS)[number];
type Rows = Pick<Connections, "connections" | "requests">;
/** The teams of each line. */
const teamsIn = (rows: Rows | null) => rows ? [...rows.connections, ...rows.requests].flatMap(({ team }) => team ?? []) : [];
/** The same lines, with teams that can be told apart. */
function withNames<Value extends Rows>(rows: Value, named: ReturnType<typeof useTeamNames>): Value {
  return { ...rows, connections: rows.connections.map((one) => one.team ? { ...one, team: { ...one.team, name: named(one.team) } } : one), requests: rows.requests.map((one) => ({ ...one, team: { ...one.team, name: named(one.team) } })) };
}
type Open = { id: string; what: "manage" | "end" } | null;

/** What works as the person, and for an administrator what works on the whole server. */
export function ConnectionsPage({ server, tab, List = OwnTable }: { server: ConnectionsServer; /** From the address. */ tab: ConnectionTab; /** Another way to show the own ones. */ List?: ComponentType<ListProps> }) {
  const t = useTranslations("connections");
  const { Link } = useApp();
  const { answer, retry, look, show } = useAnswer(() => server.list(), "connections");
  useFresh(look);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [key, setKey] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const change = useChange(), nameOf = useName();
  const named = useTeamNames(answer?.ok ? [...answer.value.teams, ...teamsIn(answer.value)] : []), data = answer?.ok ? withNames(answer.value, named) : null;
  const row = data?.connections.find(({ id }) => id === open?.id);
  // A connection works in a team. An administrator comes here without one, for those of everybody.
  const inTeam = data !== null && data.teams.length > 0;
  const changed = (value: Connections) => show({ ok: true, value });
  const choose = (what: "manage" | "end") => (id: string) => { setEnded(null); setOpen({ id, what }); };
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex min-h-11 flex-wrap items-center gap-3">
        <h1 className="flex-1 text-title">{t("title")}</h1>
        {inTeam && tab === "mine" && <Button variant="primary" onClick={() => setAdding(true)}><Plus aria-hidden className="size-4" />{t("add")}</Button>}
      </div>
      <nav aria-label={t("title")} className="mb-5 flex gap-1 border-b border-line">
        {CONNECTION_TABS.filter((one) => one === "mine" || one === "tools" || data?.administers).map((one) => (
          <Link key={one} href={one === "mine" ? "/connections" : `/connections/${one}`} aria-current={one === tab ? "page" : undefined}
            className={cn("-mb-px flex min-h-11 min-w-11 items-center justify-center border-b-2 px-2 text-control sm:px-3", one === tab ? "border-primary font-semibold" : "border-transparent text-muted")}>{t(`tabs.${one}`)}</Link>
        ))}
      </nav>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice>}
      {data && tab === "mine" && (
        <div className="grid gap-6">
          {ended && <Notice tone="success">{t("ended", { name: ended })}</Notice>}
          {data.teams.map((team) => <OwnToolsNotice key={team.id} team={team} />)}
          <OwnRequests requests={data.requests} server={server} onChanged={changed} onKey={setKey} />
          {!inTeam && <div className="grid gap-3 rounded-card border border-line bg-surface p-6"><h2 className="text-heading">{t("outsideTitle")}</h2><p className="max-w-prose text-body text-muted">{t("outsideNote")}</p></div>}
          {data.connections.length > 0 ? <List data={data} onManage={choose("manage")} onEnd={choose("end")} /> : inTeam && (
            <div className="grid justify-items-start gap-3 rounded-card border border-line bg-surface p-6"><h2 className="text-heading">{t("emptyTitle")}</h2><p className="max-w-prose text-body text-muted">{t("emptyNote")}</p><Button onClick={() => setAdding(true)}>{t("add")}</Button></div>
          )}
          {inTeam && <HowToConnect data={data} />}
        </div>
      )}
      {tab === "tools" && data && <Tools server={server} />}
      {tab === "everybody" && data?.administers && <Everybody server={server} />}
      {tab === "methods" && data?.administers && <MethodsTab data={data} server={server} onChanged={changed} />}
      {adding && data && <AddDialog data={data} server={server} onChanged={changed} onKey={setKey} onClose={() => setAdding(false)} />}
      {key && <KeyOnce value={key} onClose={() => setKey(null)} />}
      {row && open?.what === "manage" && <ManageDialog key={row.id} row={row} server={server} isYours mayExtend={data!.administers || !data!.methods[row.method].needsApproval} onChanged={changed} onEnd={() => choose("end")(row.id)} onClose={() => setOpen(null)} />}
      {row && open?.what === "end" && <EndDialog row={row} onClose={() => setOpen(null)} end={(done) => ({ ...change, go: () => void change.run(() => server.end(row.id), (value) => { changed(value); setEnded(nameOf(row)); done(); }) })} />}
    </div>
  );
}

function OwnTable({ data, ...rest }: ListProps) {
  const t = useTranslations("connections");
  return <ConnectionTable rows={data.connections} label={t("mine")} {...rest} />;
}

function Tools({ server }: { server: ConnectionsServer }) {
  const t = useTranslations("connections");
  const { language } = useApp();
  const { answer, retry } = useAnswer(() => server.tools(language), `tools ${language}`);
  const [word, setWord] = useState("");
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice>;
  const wanted = word.trim().toLowerCase();
  const found = answer.value.filter(({ name, does }) => `${name} ${does}`.toLowerCase().includes(wanted));
  return (
    <div className="grid gap-6">
      <p className="max-w-prose text-body text-muted">{t("toolsNote")}</p>
      <SearchInput className="max-w-sm" aria-label={t("findTool")} placeholder={t("findTool")} value={word} onChange={(event) => setWord(event.target.value)} />
      {found.length === 0 && <p className="text-control text-muted">{t("noTool")}</p>}
      {(["read", "write", "manage"] as const).map((needs) => {
        const own = found.filter((one) => one.needs === needs);
        return own.length > 0 && (
          <section key={needs} className="grid gap-2">
            <div><h2 className="text-heading">{t(`needs.${needs}`)}</h2><p className="text-control text-muted">{t(`needsNotes.${needs}`)}</p></div>
            <ul aria-label={t(`needs.${needs}`)} className="divide-y divide-line rounded-card border border-line bg-surface">
              {own.map(({ name, does, inputs }) => (
                <li key={name} className="grid gap-x-6 gap-y-2 p-4 md:grid-cols-2">
                  <div className="min-w-0"><h3 className="break-words font-mono text-control font-semibold">{name}</h3><p className="text-control">{does}</p></div>
                  {inputs.length === 0 ? <p className="text-caption text-muted">{t("noInputs")}</p> : (
                    <dl className="grid content-start gap-1.5 text-caption">{inputs.map((input) => <div key={input.name}><dt className="inline font-mono font-semibold">{input.name}</dt>{input.required && <> <Badge>{t("required")}</Badge></>} <dd className="inline text-muted">{input.about}</dd></div>)}</dl>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Everybody({ server }: { server: ConnectionsServer }) {
  const t = useTranslations("connections");
  const { account } = useApp();
  const { answer, retry, refresh, look } = useAnswer(() => server.everybody(), "everybody");
  useFresh(look);
  const [open, setOpen] = useState<Open>(null);
  const [word, setWord] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const change = useChange(), nameOf = useName();
  const named = useTeamNames(answer?.ok ? teamsIn(answer.value) : []);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice>;
  const { connections, requests } = withNames(answer.value, named);
  const row = connections.find(({ id }) => id === open?.id), wanted = word.trim().toLowerCase();
  const found = connections.filter((one) => `${nameOf(one)} ${one.ownerEmail} ${one.tool ?? ""}`.toLowerCase().includes(wanted));
  return (
    <div className="grid gap-6">
      {told && <Notice tone="success">{told}</Notice>}
      <section className="grid gap-2">
        <h2 className="text-heading">{t("openRequests", { count: requests.length })}</h2>
        {requests.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-6 text-control text-muted">{t("noRequests")}</p>
          : <ul aria-label={t("openRequests", { count: requests.length })} className="divide-y divide-line rounded-card border border-line bg-surface">{requests.map((one) => <li key={one.id} className="grid gap-4 p-4"><Decide request={one} server={server} onDone={(what) => { setTold(t(what, { email: one.byEmail })); refresh(); }} /></li>)}</ul>}
      </section>
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 text-heading">{t("all")}</h2><SearchInput className="w-full sm:w-72" aria-label={t("find")} placeholder={t("find")} value={word} onChange={(event) => setWord(event.target.value)} /></div>
        {found.length === 0 ? <p role="status" className="text-control text-muted">{t("noneFound")}</p> : <ConnectionTable withOwner rows={found} label={t("all")} onManage={(id) => setOpen({ id, what: "manage" })} onEnd={(id) => setOpen({ id, what: "end" })} />}
      </section>
      {row && open?.what === "manage" && <ManageDialog key={row.id} row={row} server={server} isYours={row.ownerEmail === account.email} mayExtend onChanged={refresh} onEnd={() => setOpen({ id: row.id, what: "end" })} onClose={() => setOpen(null)} />}
      {row && open?.what === "end" && <EndDialog row={row} onClose={() => setOpen(null)} end={(done) => ({ ...change, go: () => void change.run(() => server.endOf(row.id), () => { setTold(t("ended", { name: nameOf(row) })); done(); refresh(); }) })} />}
    </div>
  );
}

/** An approval can give what was asked for or less. More is not offered. */
function Decide({ request, server, onDone }: { request: ConnectionRequest; server: ConnectionsServer; onDone: (what: "approvedOf" | "rejectedOf") => void }) {
  const t = useTranslations("connections"), wanted = useWanted(), { ago } = useWhen();
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const [given, setGiven] = useState<ConnectionTerms>({ access: request.access, days: request.days });
  const [reason, setReason] = useState("");
  const { busy, problem, run } = useChange();
  const less = given.access !== request.access || given.days !== request.days;
  const named = { name: request.name, email: request.byEmail };
  const go = () => void run(() => (open === "approve" ? server.approve(request.id, given, reason.trim() || null) : server.reject(request.id, reason.trim() || null)), () => onDone(open === "approve" ? "approvedOf" : "rejectedOf"));
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="break-words text-control font-semibold">{request.name}</p>
          <p className="break-words text-caption text-muted">{request.byEmail} · {t(`methods.${request.method}`)} · {t("askedAt", { time: ago(request.askedAt) })}</p>
          <p className="mt-1 text-control">{t("wants")}: {request.team.name} · {wanted(request)}</p>
          {request.purpose && <p className="mt-2 max-w-prose break-words border-l-2 border-line-strong pl-3 text-control text-muted">{request.purpose}</p>}
        </div>
        {!open && <span className="flex gap-2"><Button aria-label={t("rejectNamed", named)} onClick={() => setOpen("reject")}>{t("reject")}</Button><Button variant="primary" aria-label={t("approveNamed", named)} onClick={() => setOpen("approve")}>{t("approve")}</Button></span>}
      </div>
      {open && (
        <div role="group" aria-label={t(open === "approve" ? "approveNamed" : "rejectNamed", named)} className="grid gap-4 rounded-card border border-line bg-background p-4">
          <Problem problem={problem} />
          {open === "approve" && (
            <>
              <div className="grid gap-1.5"><p className="text-control font-semibold">{t("access")}</p><AccessCards value={given.access} most={request.access} onChange={(access) => setGiven({ ...given, access })} /></div>
              <div className="grid gap-1.5 sm:max-w-xs"><p className="text-control font-semibold">{t("expiry")}</p><DaysSelect value={given.days} most={request.days} onChange={(days) => setGiven({ ...given, days: days as number | null })} /></div>
              <p className="text-caption text-muted">{t(less ? "givesLess" : "onlyNarrower")}</p>
            </>
          )}
          <Field label={t("reason")}>{(id) => <Textarea id={id} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />}</Field>
          <div className="flex justify-end gap-2"><Button onClick={() => setOpen(null)}>{t("cancel")}</Button><Button variant={open === "approve" ? "primary" : "danger"} busy={busy} onClick={go}>{t(open === "approve" ? "approve" : "reject")}</Button></div>
        </div>
      )}
    </>
  );
}

function MethodsTab({ data, server, onChanged }: { data: Connections; server: ConnectionsServer; onChanged: (data: Connections) => void }) {
  const t = useTranslations("connections");
  const { busy, problem, run } = useChange();
  const [saved, setSaved] = useState(false);
  const set = (method: Method, next: Partial<Connections["methods"][Method]>) => { setSaved(false); void run(() => server.setMethod(method, { ...data.methods[method], ...next }), (value) => { onChanged(value); setSaved(true); }); };
  return (
    <div className="grid gap-4">
      <p className="max-w-prose text-body text-muted">{t("methodsNote")}</p>
      <Problem problem={problem} />
      {(["browser", "key"] as const).map((method) => {
        const { on, needsApproval } = data.methods[method];
        const box = (label: string, note: string, checked: boolean, disabled: boolean, change: (is: boolean) => void) => (
          <label className={cn("flex min-h-11 items-start gap-3 py-1.5", disabled ? "text-muted" : "cursor-pointer")}><Checkbox aria-label={`${t(`methods.${method}`)}: ${label}`} className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={(is) => change(is === true)} /><span><span className="block text-control font-medium">{label}</span><span className="block text-caption text-muted">{note}</span></span></label>
        );
        return (
          <section key={method} aria-label={t(`methods.${method}`)} className="grid gap-2 rounded-card border border-line bg-surface p-4">
            <div><h2 className="flex flex-wrap items-center gap-2 text-heading">{t(`methods.${method}`)}<Badge tone={on ? "success" : "plain"}>{t(on ? "isOn" : "isOff")}</Badge></h2><p className="text-control text-muted">{t(`methodNotes.${method}`)}</p></div>
            {box(t("mayUse"), t("mayUseNote"), on, busy, (is) => set(method, { on: is }))}
            {box(t("mustAsk"), t("mustAskNote"), needsApproval, busy || !on, (is) => set(method, { needsApproval: is }))}
          </section>
        );
      })}
      <p role="status" className="min-h-6 text-control text-success">{saved && !busy && t("saved")}</p>
    </div>
  );
}
