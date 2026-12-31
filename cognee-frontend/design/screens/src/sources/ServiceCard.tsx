import { Badge, Button, Textarea } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { AskForm } from "../requests/parts";
import { useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import { ConnectButton, SourceMark, SourceRow, useBrings } from "./parts";
import { SLACK_GUIDE } from "./SlackGuide";
import type { DataSource, SourceService, UseAsker, UseRequest } from "./types";

export interface ServiceCardProps {
  service: SourceService;
  sources: DataSource[];
  administers: boolean;
  /** Otherwise nothing is offered that the server would refuse. */
  mayWrite: boolean;
  /** The service something is done with now. */
  busy: string | null;
  onConnect: () => void;
  onManage: () => void;
  /** These say whether it was done. */
  onAsk: (message: string | null) => Promise<boolean>;
  onForget: (requestId: string) => Promise<boolean>;
  onReject: (requestId: string, reason: string | null) => Promise<boolean>;
}

/** A service with the next thing to do, whoever looks and whatever the server has. */
export function ServiceCard({ service, sources, administers, mayWrite, busy, onConnect, onManage, onAsk, onForget, onReject }: ServiceCardProps) {
  const t = useTranslations("sources"), { Link } = useApp(), brings = useBrings(), [asking, setAsking] = useState(false), { id, name, on, hidden, mine, askers, accounts } = service, working = busy === id;
  return (
    <section aria-label={name} className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex items-center gap-3 px-4 py-3">
        <SourceMark provider={service} /><div className="min-w-0 flex-1"><h2 className="text-heading">{name}</h2><p className="text-caption text-muted">{brings(id)}</p></div>
        {hidden || (!mayWrite && (on || !administers)) ? null : !mayWrite ? <Button className="shrink-0" aria-label={t("app.prepareNamed", { name })} disabled={busy !== null} onClick={onConnect}>{t("app.prepare")}</Button> : on || administers ? <ConnectButton provider={service} again={on && sources.some(({ ended }) => !ended)} busy={busy} onConnect={onConnect} />
          : !mine && !asking && <Button className="shrink-0" aria-label={t("use.askNamed", { name })} disabled={busy !== null} onClick={() => setAsking(true)}>{t("use.ask")}</Button>}
      </div>
      {hidden && <p className="border-t border-line px-4 py-3 text-control text-muted">{t("hiddenCard")}</p>}
      {!on && !hidden && mayWrite && asking && !mine && <Asking busy={working} onClose={() => setAsking(false)} onSend={async (message) => { if (await onAsk(message)) setAsking(false); }} />}
      {!on && mine && <Mine request={mine} name={name} busy={working} onForget={() => void onForget(mine.id)} />}
      {!on && askers.length > 0 && <ul className="divide-y divide-line border-t border-line">{askers.map((one) => <li key={one.id}><Asker asker={one} name={name} busy={working} onReject={(reason) => onReject(one.id, reason)} /></li>)}</ul>}
      {sources.length > 0 && <ul className="divide-y divide-line border-t border-line">{sources.map((source) => <li key={source.id}><SourceRow named source={source} /></li>)}</ul>}
      {id === "slack" && on && !hidden && <Link href={SLACK_GUIDE} className="flex min-h-11 items-center border-t border-line px-4 text-control font-semibold underline underline-offset-4">{t("slack.title")}</Link>}
      {on && administers && <div className="flex items-center gap-3 border-t border-line py-1 pl-4 pr-1"><span className="min-w-0 flex-1 text-caption text-muted">{t("app.accounts", { count: accounts ?? 0 })}</span><Button variant="ghost" aria-label={t("app.manageNamed", { name })} onClick={onManage}>{t("app.manage")}</Button></div>}
    </section>
  );
}

function Asking({ busy, onClose, onSend }: { busy: boolean; onClose: () => void; onSend: (message: string | null) => Promise<void> }) {
  const x = useTranslations("sources.use"), t = useTranslations("requests"), form = useId();
  return (
    <div className="grid gap-4 border-t border-line p-4">
      <p className="text-control">{x("note")}</p>
      <AskForm id={form} kind="level" onSend={(_, message) => void onSend(message.trim() || null)} />
      <div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>{t("cancel")}</Button><Button type="submit" form={form} variant="primary" busy={busy}>{t("send")}</Button></div>
    </div>
  );
}

function Mine({ request: { state, askedAt, reason }, name, busy, onForget }: { request: UseRequest; name: string; busy: boolean; onForget: () => void }) {
  const x = useTranslations("sources.use"), t = useTranslations("requests"), ago = useAgo(), waits = state === "waiting", what = x("askNamed", { name });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 pl-4 pr-1">
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex flex-wrap items-center gap-2 text-control font-medium">{x("mine")}<Badge tone={waits ? "warning" : "danger"}>{t(`states.${state}`)}</Badge></p>
        <p className="text-caption text-muted">{t("askedAt", { time: ago(askedAt) })}</p>
        {reason && <p className="mt-1 break-words text-control">{t("answer", { reason })}</p>}
      </div>
      <Button variant="ghost" busy={busy} aria-label={t(waits ? "withdrawNamed" : "putAwayNamed", { what })} onClick={onForget}>{t(waits ? "withdraw" : "putAway")}</Button>
    </div>
  );
}

/** Connecting the service is the yes. */
export function Asker({ asker: { email, message, askedAt }, name, busy, onReject }: { asker: UseAsker; name: string; busy: boolean; onReject: (reason: string | null) => Promise<boolean> }) {
  const x = useTranslations("sources.use"), t = useTranslations("requests"), ago = useAgo(), field = useId(), [open, setOpen] = useState(false), [reason, setReason] = useState("");
  return (
    <div className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-48"><p className="break-words text-control font-medium">{x("wants", { email })}</p><p className="text-caption text-muted">{t("askedAt", { time: ago(askedAt) })}</p>{message && <p className="mt-1 break-words border-l-2 border-line-strong pl-3 text-control text-muted">{message}</p>}</div>
        {!open && <Button aria-label={x("rejectNamed", { email, name })} onClick={() => setOpen(true)}>{t("reject")}</Button>}
      </div>
      {open && (
        <div className="grid gap-2">
          <label htmlFor={field} className="text-control font-semibold">{t("reason", { name: email })}</label><Textarea id={field} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className="flex flex-wrap justify-end gap-2"><Button onClick={() => setOpen(false)}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void onReject(reason.trim() || null)}>{t("rejectDo")}</Button></div>
        </div>
      )}
    </div>
  );
}
