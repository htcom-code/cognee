import { Badge, Button, Loading, Notice } from "@cognee-ui/core";
import { Plus } from "lucide-react";
import { useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { Failures, notifyGroups, SendBox, toggled, useNotifyChange, type NotifyProps } from "./parts";
import type { NotifyServer, NotifySettings, Way } from "./types";
import { WayDialog } from "./WayDialog";

/** By message. Each line says which ways it goes. */
function ByMessage({ data, busy, choose, onAdd, onEdit }: NotifyProps) {
  const t = useTranslations("notify");
  return (
    <>
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-heading">{t("ways")}</h2><Button onClick={onAdd}><Plus aria-hidden className="size-4" />{t("add")}</Button></div>
        <ul aria-label={t("ways")} className="divide-y divide-line rounded-card border border-line bg-surface">
          <li className="flex items-center gap-3 px-4 py-3 text-control"><span className="flex-1 font-medium">{t("mail")}</span><Badge tone={data.mailWorks ? "success" : "warning"}>{t(data.mailWorks ? "works" : "notSet")}</Badge></li>
          {data.ways.map((way) => <li key={way.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"><span className="min-w-0 flex-1 basis-48"><span className="block break-words text-control font-medium">{way.name}</span><span className="block break-all text-caption text-muted">{way.address}</span></span><Button aria-label={t("changeNamed", { name: way.name })} onClick={() => onEdit(way)}>{t("change")}</Button></li>)}
        </ul>
      </section>
      {notifyGroups(data.events).map(({ id: group, events }) => (
        <section key={group} className="grid gap-2">
          <h2 className="text-heading">{t(`groups.${group}`)}</h2>
          <p className="text-control text-muted">{t(`groupNotes.${group}`)}</p>
          <ul aria-label={t(`groups.${group}`)} className="divide-y divide-line rounded-card border border-line bg-surface">
            {events.map(({ id, mail, to }) => (
              <li key={id} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2.5">
                <p className="min-w-0 flex-1 basis-56 text-control font-medium">{t(`events.${id}`)}</p>
                <div className="flex flex-wrap gap-x-5"><SendBox label={t("mail")} name={t("sendBy", { event: t(`events.${id}`), way: t("mail") })} on={mail} busy={busy} onChange={(on) => choose(id, on, to)} />{data.ways.map((way) => <SendBox key={way.id} label={way.name} name={t("sendBy", { event: t(`events.${id}`), way: way.name })} on={to.includes(way.id)} busy={busy} onChange={(on) => choose(id, mail, toggled(to, way.id, on))} />)}</div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Who is told of what, and how. A page of its own for the server, and a tab of the page of a team. */
export function NotifyPage({ server, scope, List = ByMessage }: { server: NotifyServer; scope: "server" | "team"; /** Another way to show them. */ List?: ComponentType<NotifyProps> }) {
  const t = useTranslations("notify");
  const { Link } = useApp();
  const { answer, retry, show } = useAnswer(() => server.load(), scope);
  const [editing, setEditing] = useState<Way | "new" | null>(null);
  const { busy, problem, run } = useNotifyChange();
  const changed = (value: NotifySettings) => show({ ok: true, value });
  const data = answer?.ok ? answer.value : null;
  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <div className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1 basis-60">{scope === "team" ? <h2 className="text-heading">{t("teamTitle")}</h2> : <h1 className="text-title">{t("title")}</h1>}<p className="mt-1 max-w-prose text-body text-muted">{t(scope === "team" ? "teamNote" : "note")}</p></div>{scope === "server" && <Link href="/settings/mail" className={linkButton(false)}>{t("mailSettings")}</Link>}</div>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>}
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {data && !data.mailWorks && <Notice tone="warning">{t(scope === "team" ? "noMailTeam" : "noMail")}</Notice>}
      {data && <Failures failures={data.failures} busy={busy} onRetry={(id) => void run(() => server.retry(id), changed)} />}
      {data && <List data={data} busy={busy} choose={(event, mail, to) => void run(() => server.choose(event, mail, to), changed)} onAdd={() => setEditing("new")} onEdit={setEditing} />}
      {data && <p className="max-w-prose text-control text-muted">{t("decideNote")}</p>}
      {editing && <WayDialog way={editing === "new" ? null : editing} server={server} scope={scope} onClose={() => setEditing(null)} onSaved={(value) => { setEditing(null); changed(value); }} />}
    </div>
  );
}
