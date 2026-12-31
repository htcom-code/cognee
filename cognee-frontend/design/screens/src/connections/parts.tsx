import { Badge, Button, ChoiceCards, cn, Dialog, Input, Loading, Notice, Select, Textarea } from "@cognee-ui/core";
import { Check, Copy } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { useAgo, useClock } from "../shell/time";
import { OwnToolsNotice } from "../team-settings/limits";
import { useTeamNames } from "../shell/team-names";
import type { Access, Connection, ConnectionAnswer, ConnectionProblem, ConnectionRequest, Connections, ConnectionsServer, ConnectionTerms, Method } from "./types";

const DAY = 86_400_000;
export const DAYS = [7, 30, 90, 365, null] as const;
export interface ListProps { data: Connections; onManage: (id: string) => void; onEnd: (id: string) => void }

export function useWhen() {
  const format = useFormatter(), now = useClock(), ago = useAgo(), t = useTranslations("connections");
  return {
    ago, day: (time: string) => format.dateTime(new Date(time), { dateStyle: "medium" }),
    used: ({ lastUsedAt }: Connection) => (lastUsedAt ? ago(lastUsedAt) : t("neverUsed")),
    ends: ({ expiresAt, state }: Connection) => (!expiresAt ? t("noExpiry") : t(state === "expired" ? "expiredWhen" : "expiresWhen", { time: format.relativeTime(new Date(expiresAt), now) })),
    /** Why somebody should look at it, the most urgent reason alone. */
    look: ({ state, expiresAt, lastUsedAt, issuedAt }: Connection) => state === "expired" ? "expired" as const : expiresAt && Date.parse(expiresAt) - now.getTime() < 7 * DAY ? "soon" as const
      : now.getTime() - Date.parse(lastUsedAt ?? issuedAt) > 30 * DAY ? "unused" as const : null,
  };
}

/** A key from before keys had names is told by its first characters. */
export function useName() {
  const t = useTranslations("connections");
  return ({ name, tool, keyStart }: Connection) => name ?? tool ?? (keyStart ? t("unnamedKey", { start: keyStart }) : t("unnamed"));
}

export function LookBadge({ row }: { row: Connection }) {
  const t = useTranslations("connections"), look = useWhen().look(row);
  return look && <Badge tone={look === "expired" ? "danger" : "warning"}>{t(`look.${look}`)}</Badge>;
}

export function RowButtons({ row, onManage, onEnd }: { row: Connection } & Omit<ListProps, "data">) {
  const t = useTranslations("connections"), name = useName()(row);
  return <span className="flex gap-1"><Button aria-label={t("manageNamed", { name })} onClick={() => onManage(row.id)}>{t("manage")}</Button><Button variant="ghost" aria-label={t("endNamed", { name })} onClick={() => onEnd(row.id)}>{t("end")}</Button></span>;
}

/** Runs one change at a time and keeps what went wrong. */
export function useChange() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ConnectionProblem | null>(null);
  async function run<Value>(ask: () => Promise<ConnectionAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) done(answer.value); else setProblem(answer.problem);
  }
  return { busy, problem, run };
}

export function Problem({ problem }: { problem: ConnectionProblem | null }) {
  const t = useTranslations("connections.problems");
  return problem && <Notice tone="danger">{t(problem)}</Notice>;
}

export function Field({ label, note, children }: { label: string; note?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="grid content-start gap-1.5"><label htmlFor={id} className="text-control font-semibold">{label}</label>{note && <p className="text-caption text-muted">{note}</p>}{children(id)}</div>;
}

/** How long, up to `most` days. `keep` is the first choice that changes nothing. */
export function DaysSelect({ value, most = null, keep, onChange }: { value: number | null | "keep"; most?: number | null; keep?: string; onChange: (days: number | null | "keep") => void }) {
  const t = useTranslations("connections");
  const days = DAYS.filter((one) => most === null || (one !== null && one <= most));
  return (
    <Select aria-label={t("expiry")} className="w-full" value={String(value)} onChange={(next) => onChange(next === "keep" ? "keep" : next === "null" ? null : Number(next))}
      options={[...(keep ? [{ value: "keep", label: keep }] : []), ...days.map((one) => ({ value: String(one), label: one === null ? t("noExpiry") : t("forDays", { count: one }) }))]} />
  );
}

export function AccessCards({ value, most, onChange }: { value: Access; most: Access; onChange: (access: Access) => void }) {
  const t = useTranslations("connections");
  return <ChoiceCards<Access> aria-label={t("access")} className="sm:grid-cols-2" value={value} onChange={onChange} options={(["read", "write"] as const).filter((one) => one === "read" || most === "write").map((one) => ({ value: one, label: t(`accesses.${one}`), note: t(`accessNotes.${one}`) }))} />;
}

/** Something to take along, with a button that copies it. */
export function CopyField({ value, label, onCopied }: { value: string; label: string; onCopied?: () => void }) {
  const t = useTranslations("connections");
  const [told, setTold] = useState<"copied" | "notCopied" | null>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setTold("copied"); onCopied?.(); } catch { setTold("notCopied"); }
  }
  return (
    <div className="grid gap-1.5">
      <div className="flex gap-2">
        <Input readOnly aria-label={label} value={value} className="min-w-0 flex-1 font-mono" onFocus={(event) => event.currentTarget.select()} />
        <Button onClick={() => void copy()}>{told === "copied" ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}{t("copy")}</Button>
      </div>
      <p role="status" className="min-h-5 text-caption text-muted">{told && t(told)}</p>
    </div>
  );
}

/** Text to take along as it is, over as many lines as it needs. */
export function CopyText({ label, value, code, long }: { label: string; value: string; /** Settings, where the indents count. */ code?: boolean; /** Only its beginning is in sight, and the rest is reached by scrolling. */ long?: boolean }) {
  const t = useTranslations("connections"), [told, setTold] = useState<"copied" | "notCopied" | null>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setTold("copied"); } catch { setTold("notCopied"); }
  }
  return (
    <div role="group" aria-label={label} className="grid grid-cols-1 gap-1.5">
      <div className="flex flex-wrap items-start gap-2 rounded-control bg-sunken p-2 sm:flex-nowrap">
        <pre tabIndex={long ? 0 : undefined} className={cn("min-w-0 flex-1 basis-full whitespace-pre-wrap wrap-anywhere p-1.5 text-control sm:basis-0", code && "font-code", long && "max-h-60 overflow-y-auto")}>{value}</pre>
        <Button className="ml-auto shrink-0" aria-label={t("copyNamed", { what: label })} onClick={() => void copy()}>{told === "copied" ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}{t("copy")}</Button>
      </div>
      <p role="status" className={told ? "text-caption text-muted" : "sr-only"}>{told && t(told)}</p>
    </div>
  );
}

/** The only time a key is seen. Closing before it was copied asks once more. */
export function KeyOnce({ value, onClose }: { value: string; onClose: () => void }) {
  const t = useTranslations("connections");
  const [copied, setCopied] = useState(false);
  const [sure, setSure] = useState(false);
  const close = () => { if (copied || sure) onClose(); else setSure(true); };
  return (
    <Dialog title={t("keyTitle")} closeLabel={t("close")} onClose={close} footer={<Button variant="primary" onClick={close}>{t(sure && !copied ? "closeAnyway" : "keptIt")}</Button>}>
      <div className="grid gap-4">
        <Notice tone="warning">{t(sure && !copied ? "keyNotCopied" : "keyOnce")}</Notice>
        <CopyField value={value} label={t("keyTitle")} onCopied={() => setCopied(true)} />
        <p className="text-control text-muted">{t("keyCare")}</p>
      </div>
    </Dialog>
  );
}

function Facts({ row }: { row: Connection }) {
  const t = useTranslations("connections"), when = useWhen();
  const facts = [[t("method"), t(`methods.${row.method}`) + (row.keyStart ? ` (${row.keyStart}…)` : "")], ...(row.tool ? [[t("tool"), row.tool]] : []), [t("owner"), row.ownerEmail], [t("team"), row.team?.name ?? t("noTeam")], [t("access"), t(`accesses.${row.access}`)], [t("issued"), when.day(row.issuedAt)], [t("expiry"), when.ends(row)], [t("lastUsed"), when.used(row)]];
  return <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">{facts.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-caption text-muted">{name}</dt><dd className="break-words text-control font-medium">{value}</dd></div>)}</dl>;
}

/** Nothing here does not mean unused: the server gives nobody the calls of another team, and deletes old ones. */
function Calls({ server, row: { id, lastUsedAt } }: { server: ConnectionsServer; row: Connection }) {
  const t = useTranslations("connections"), { ago } = useWhen();
  const { answer, retry } = useAnswer(() => server.calls(id), id);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>;
  if (answer.value.length === 0) return <p className="text-control text-muted">{lastUsedAt ? t("noCallsHere", { time: ago(lastUsedAt) }) : t("noCalls")}</p>;
  return (
    <ul aria-label={t("calls")} className="divide-y divide-line rounded-card border border-line">
      {answer.value.map((call, index) => (
        <li key={index} className="flex flex-wrap items-center gap-x-3 px-3 py-2 text-control">
          <span className="min-w-0 flex-1 basis-40 break-words"><span className="font-mono">{call.tool}</span>{call.dataset && <span className="text-muted"> · {call.dataset}</span>}</span>
          {!call.ok && <Badge tone="danger">{t("callFailed")}</Badge>}<span className="text-caption text-muted">{ago(call.at)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Everything about one connection. Of somebody else it can only be read and ended. */
export function ManageDialog({ row, server, isYours, mayExtend, onChanged, onEnd, onClose }: { row: Connection; server: ConnectionsServer; isYours: boolean; /** Not where the method needs approval, unless they administer the server: then the end can only come nearer. */ mayExtend: boolean; onChanged: (data: Connections) => void; onEnd: () => void; onClose: () => void }) {
  const t = useTranslations("connections"), now = useClock(), title = useName()(row);
  const [name, setName] = useState(row.name ?? "");
  const [days, setDays] = useState<number | null | "keep">("keep");
  const { busy, problem, run } = useChange();
  const renamed = name.trim() !== row.name && name.trim() !== "";
  const most = mayExtend || !row.expiresAt ? null : (Date.parse(row.expiresAt) - now.getTime()) / DAY;
  const save = () => void run(async () => {
    const first = renamed ? await server.rename(row.id, name.trim()) : null;
    if (days === "keep" || first?.ok === false) return first!;
    return server.setExpiry(row.id, days);
  }, (data) => { onChanged(data); onClose(); });
  return (
    <Dialog title={title} closeLabel={t("close")} onClose={onClose}
      footer={<div className="flex w-full flex-wrap gap-2"><Button variant="danger" onClick={onEnd}>{t("end")}</Button><span className="flex-1" /><Button onClick={onClose}>{t(isYours ? "cancel" : "close")}</Button>{isYours && <Button variant="primary" busy={busy} disabled={!renamed && days === "keep"} onClick={save}>{t("save")}</Button>}</div>}>
      <div className="grid gap-6">
        {problem === "tooWide" ? <Notice tone="danger">{t("onlySooner")}</Notice> : <Problem problem={problem} />}
        <Facts row={row} />
        {row.followsTeam && <Notice tone="info">{t("followsTeam")}</Notice>}
        {isYours && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("name")}>{(id) => <Input id={id} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />}</Field>
            <div className="grid content-start gap-1.5"><p className="text-control font-semibold">{t("changeExpiry")}</p><DaysSelect value={days} most={most} keep={t("keepExpiry")} onChange={setDays} />{!mayExtend && <p className="text-caption text-muted">{t("onlySooner")}</p>}</div>
          </div>
        )}
        <section className="grid gap-2"><h3 className="text-control font-semibold">{t("calls")}</h3><Calls server={server} row={row} /></section>
      </div>
    </Dialog>
  );
}

export function EndDialog({ row, end, onClose }: { row: Connection; end: (done: () => void) => { busy: boolean; problem: ConnectionProblem | null; go: () => void }; onClose: () => void }) {
  const t = useTranslations("connections");
  const { busy, problem, go } = end(onClose), name = useName()(row);
  return (
    <Dialog title={t("endQuestion", { name })} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("keep")}</Button><Button variant="danger" busy={busy} onClick={go}>{t("end")}</Button></>}>
      <div className="grid gap-4">
        <Problem problem={problem} />
        <ul className="grid list-disc gap-1.5 pl-5 text-body"><li>{t("endStops")}</li><li>{t("endKeeps")}</li><li>{t(row.method === "key" ? "endAgainKey" : "endAgainBrowser")}</li></ul>
        <Facts row={row} />
      </div>
    </Dialog>
  );
}

/** A tool signs in by itself, or a key is made for it. */
export function AddDialog({ data, server, onChanged, onKey, onClose }: { data: Connections; server: ConnectionsServer; onChanged: (data: Connections) => void; onKey: (key: string) => void; onClose: () => void }) {
  const t = useTranslations("connections");
  const on = (["browser", "key"] as const).filter((one) => data.methods[one].on);
  const [method, setMethod] = useState<Method>(on[0] ?? "browser");
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [teamId, setTeamId] = useState(data.teams[0]?.id ?? "");
  const [access, setAccess] = useState<Access>("read");
  const [days, setDays] = useState<number | null>(90);
  const { busy, problem, run } = useChange();
  const asks = data.methods.key.needsApproval;
  const named = useTeamNames(data.teams);
  const team = data.teams.find(({ id }) => id === teamId), most = team?.mayWrite ? "write" : "read";
  const send = () => void run(() => server.askKey({ name: name.trim(), purpose: purpose.trim(), teamId, access: most === "read" ? "read" : access, days }), ({ key, connections }) => { onChanged(connections); onClose(); if (key) onKey(key); });
  const making = method === "key" && on.includes("key");
  return (
    <Dialog title={t("add")} closeLabel={t("close")} onClose={onClose}
      footer={making ? <><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!name.trim() || (asks && !purpose.trim())} onClick={send}>{t(asks ? "sendRequest" : "makeKey")}</Button></> : <Button onClick={onClose}>{t("close")}</Button>}>
      <div className="grid gap-5">
        {on.length === 0 ? <Notice tone="warning">{t("allOff")}</Notice> : <ChoiceCards<Method> aria-label={t("method")} className="sm:grid-cols-2" value={method} onChange={setMethod} options={on.map((one) => ({ value: one, label: t(`methods.${one}`), note: t(`methodNotes.${one}`) }))} />}
        {method === "browser" && on.includes("browser") && (data.address === null ? <Notice tone="warning">{t("noAddress")}</Notice> : (
          <ol className="grid list-decimal gap-3 pl-5 text-body">
            <li><p className="mb-2">{t("browserSteps.address")}</p><CopyField value={data.address} label={t("address")} /></li>
            <li>{t("browserSteps.signIn")}</li><li>{t("browserSteps.allow")}</li>
          </ol>
        ))}
        {making && (
          <>
            <Problem problem={problem} />
            {asks && <Notice tone="info">{t("needsApproval")}</Notice>}
            <Field label={t("name")} note={t("nameNote")}>{(id) => <Input id={id} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />}</Field>
            {asks && <Field label={t("purpose")} note={t("purposeNote")}>{(id) => <Textarea id={id} rows={2} value={purpose} onChange={(event) => setPurpose(event.target.value)} />}</Field>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5"><p className="text-control font-semibold">{t("team")}</p><Select aria-label={t("team")} className="w-full" value={teamId} onChange={setTeamId} options={data.teams.map((one) => ({ value: one.id, label: named(one) }))} /></div>
              <div className="grid gap-1.5"><p className="text-control font-semibold">{t("expiry")}</p><DaysSelect value={days} onChange={(next) => setDays(next as number | null)} /></div>
            </div>
            {team && <OwnToolsNotice team={team} />}
            <div className="grid gap-1.5"><p className="text-control font-semibold">{t("access")}</p><AccessCards value={most === "read" ? "read" : access} most={most} onChange={setAccess} />{most === "read" && <p className="text-caption text-muted">{t("onlyRead")}</p>}</div>
          </>
        )}
      </div>
    </Dialog>
  );
}

export function useWanted() {
  const t = useTranslations("connections");
  return ({ access, days }: ConnectionTerms) => `${t(`accesses.${access}`)} · ${days === null ? t("noExpiry") : t("forDays", { count: days })}`;
}

/** What the person asked for and has not put away. An approved key waits here to be seen once. */
export function OwnRequests({ requests, server, onChanged, onKey }: { requests: ConnectionRequest[]; server: ConnectionsServer; onChanged: (data: Connections) => void; onKey: (key: string) => void }) {
  const t = useTranslations("connections"), wanted = useWanted(), { ago } = useWhen();
  const { busy, problem, run } = useChange();
  if (requests.length === 0) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-heading">{t("yourRequests")}</h2>
      <Problem problem={problem} />
      <ul aria-label={t("yourRequests")} className="divide-y divide-line rounded-card border border-line bg-surface">
        {requests.map((one) => {
          const less = one.given && (one.given.access !== one.access || one.given.days !== one.days);
          return (
            <li key={one.id} className="flex flex-wrap items-start gap-x-4 gap-y-3 p-4">
              <div className="min-w-0 flex-1 basis-72">
                <p className="flex flex-wrap items-center gap-2 text-control font-semibold">{one.name}<Badge tone={one.state === "waiting" ? "warning" : one.state === "approved" ? "success" : "danger"}>{t(`states.${one.state}`)}</Badge></p>
                <p className="text-caption text-muted">{one.team.name} · {wanted(one.given ?? one)} · {t("askedAt", { time: ago(one.askedAt) })}</p>
                {less && <p className="mt-1 text-control">{t("gotLess", { wanted: wanted(one) })}</p>}
                {one.reason && <p className="mt-2 max-w-prose break-words border-l-2 border-line-strong pl-3 text-control text-muted">{one.reason}</p>}
              </div>
              <span className="flex flex-wrap gap-2">
                {one.state === "approved" && one.method === "key" ? <Button variant="primary" busy={busy} onClick={() => void run(() => server.collect(one.id), ({ key, connections }) => { onChanged(connections); onKey(key); })}>{t("seeKey")}</Button>
                  : <Button busy={busy} onClick={() => void run(() => server.withdraw(one.id), onChanged)}>{t(one.state === "waiting" ? "withdraw" : "putAway")}</Button>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
