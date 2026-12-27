import { Button, Input, Loading, Notice } from "@cognee-ui/core";
import { useEffect, useState, type FormEvent } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useSize } from "../datasets/work-parts";
import { useAnswer } from "../shell/context";
import { useAgo, useFresh } from "../shell/time";
import type { Backup, BackupProblem, Backups, BackupServer } from "./types";

const SHOWN = 5, SENDING = 10 * 60_000;

/** Whether the newest one is still on its way to the other repository. After some minutes nobody waits for it any more. */
const onItsWay = ({ backups: [last], remote }: Backups) => !!remote && last?.state === "done" && !last.push && last.finishedAt !== null && Date.now() - Date.parse(last.finishedAt) < SENDING;

/** What the server has saved of itself, one more now, and where else it goes. */
export function BackupPage({ server }: { server: BackupServer }) {
  const t = useTranslations("backup"), { answer, retry, look, show } = useAnswer(() => server.load(), "backup"), saved = answer?.ok ? answer.value : null;
  const runs = saved?.backups.some(({ state }) => state === "running") ?? false, moves = runs || (saved !== null && onItsWay(saved));
  useFresh(look);
  useEffect(() => {
    if (!moves) return;
    const timer = setInterval(look, 4000);
    return () => clearInterval(timer);
  }, [moves, look]);
  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <div><h1 className="text-title">{t("title")}</h1><p className="mt-1 text-body text-muted">{t("note")}</p></div>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={answer.problem !== "notAllowed" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice> : (
        <>
          <List all={answer.value} runs={runs} server={server} onStarted={(one) => { show({ ok: true, value: { ...answer.value, backups: [one, ...answer.value.backups.filter(({ id }) => id !== one.id)] } }); }} onRunning={look} />
          <Remote saved={answer.value} server={server} onSaved={(value) => show({ ok: true, value })} />
        </>
      )}
    </div>
  );
}

function List({ all, runs, server, onStarted, onRunning }: { all: Backups; runs: boolean; server: BackupServer; onStarted: (backup: Backup) => void; onRunning: () => void }) {
  const t = useTranslations("backup"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<BackupProblem | null>(null), [more, setMore] = useState(false);
  async function start() {
    setBusy(true); setProblem(null);
    const said = await server.start();
    setBusy(false);
    if (said.ok) return onStarted(said.value);
    setProblem(said.problem);
    if (said.problem === "running") onRunning();
  }
  return (
    <section aria-label={t("list")} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-heading">{t("list")}</h2><Button variant="primary" busy={busy} disabled={runs} onClick={() => void start()}>{t("start")}</Button></div>
      {problem && <Notice tone={problem === "running" || problem === "busy" ? "warning" : "danger"}>{t(`problems.${problem}`)}</Notice>}
      <p role="status" className="sr-only">{runs ? t("running") : ""}</p>
      {all.backups.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-6 text-center text-control text-muted">{t("none")}</p>
        : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{all.backups.slice(0, more ? undefined : SHOWN).map((one, at) => <Line key={one.id} backup={one} sends={at === 0 && onItsWay(all)} />)}</ul>}
      {!more && all.backups.length > SHOWN && <Button className="justify-self-center" onClick={() => setMore(true)}>{t("more", { count: all.backups.length - SHOWN })}</Button>}
      <p className="text-control text-muted">{t("restore")}</p>
    </section>
  );
}

function Line({ backup: { id, state, startedAt, by, problem, sizeBytes, documents, missingDocuments, things, relations, commit, push }, sends }: { backup: Backup; sends: boolean }) {
  const t = useTranslations("backup"), format = useFormatter(), ago = useAgo(), size = useSize();
  const holds = [documents !== null && t("documents", { count: documents }), things !== null && t("things", { count: things }), relations !== null && t("relations", { count: relations }), sizeBytes !== null && t("size", { size: size(sizeBytes) })].filter(Boolean).join(" · ");
  return (
    <li className="grid gap-1 px-4 py-3 text-control">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-semibold">{format.dateTime(new Date(startedAt), { dateStyle: "medium", timeStyle: "short" })}</span><span className="min-w-0 break-words text-muted">{ago(startedAt)} · {by}</span></p>
      {state === "running" ? <Loading>{t("running")}</Loading> : state === "failed" ? <p className="text-danger">{t(`failures.${problem ?? "failed"}`)}</p> : (
        <>
          {holds && <p>{holds}</p>}
          {!!missingDocuments && <p className="text-warning">{t("missing", { count: missingDocuments })}</p>}
          <p className="text-caption text-muted">{t("file")} <code className="select-all break-all">{id}.zip</code></p>
          {commit && <p className="text-caption text-muted">{t("commit")} <code className="select-all break-all">{commit.slice(0, 12)}</code></p>}
          {sends ? <Loading>{t("sending")}</Loading> : push && (push.state === "done" ? <p className="text-muted">{t("sent")}</p> : <p className="text-danger">{t(`pushes.${push.problem ?? "failed"}`)}</p>)}
        </>
      )}
    </li>
  );
}

function Remote({ saved, server, onSaved }: { saved: Backups; server: BackupServer; onSaved: (value: Backups) => void }) {
  const t = useTranslations("backup"), ago = useAgo(), { remote, lastPush, canKeepToken } = saved;
  const [address, setAddress] = useState(remote?.address ?? ""), [token, setToken] = useState(""), [busy, setBusy] = useState(false), [told, setTold] = useState<"saved" | "ended" | BackupProblem | null>(null);
  const next = address.trim(), same = next === (remote?.address ?? ""), ends = remote !== null && next === "", kept = same && !!remote?.tokenSet;
  async function save() {
    if (busy) return;
    setBusy(true); setTold(null);
    const said = await server.saveRemote(next || null, next && token ? token : undefined);
    setBusy(false);
    if (said.ok) { setToken(""); setAddress(said.value.remote?.address ?? ""); onSaved(said.value); }
    setTold(said.ok ? said.value.remote ? "saved" : "ended" : said.problem);
  }
  return (
    <form aria-label={t("remote")} className="grid gap-4 rounded-card border border-line bg-surface p-5" onChange={() => setTold(null)} onSubmit={(event: FormEvent) => { event.preventDefault(); if (!same || token) void save(); }}>
      <div><h2 className="text-heading">{t("remote")}</h2><p className="mt-1 text-control text-muted">{t("remoteNote")}</p></div>
      {remote && lastPush && <Notice tone={lastPush.state === "done" ? "success" : "danger"}>{lastPush.state === "done" ? t("lastSent", { time: ago(lastPush.at) }) : <>{t("lastFailed", { time: ago(lastPush.at) })} {t(`pushes.${lastPush.problem ?? "failed"}`)}</>}</Notice>}
      <Notice tone="warning">{t("private")}</Notice>
      <Field label={t("address")} note={t("addressNote")}>{(id) => <Input id={id} type="url" value={address} placeholder="https://example.com/team/backup.git" onChange={(event) => setAddress(event.target.value)} />}</Field>
      {canKeepToken ? <Field label={t("token")} note={t(kept ? "tokenKept" : remote?.tokenSet && next ? "tokenAgain" : "tokenNote")}>{(id) => <Input id={id} type="password" autoComplete="new-password" disabled={next === ""} value={token} onChange={(event) => setToken(event.target.value)} />}</Field> : <Notice tone="info">{t("noKeyNote")}</Notice>}
      {ends && <Notice tone="warning">{t("ends")}</Notice>}
      {told && <Notice tone={told === "saved" || told === "ended" ? "success" : "danger"}>{t(told === "saved" || told === "ended" ? told : `problems.${told}`)}</Notice>}
      <Button type="submit" variant="primary" className="justify-self-start" busy={busy} disabled={same && !token}>{t("save")}</Button>
    </form>
  );
}
