import { Button, Input, Loading, Notice, Select } from "@cognee-ui/core";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useAnswer, useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import type { MailChange, MailProblem, MailServer, MailSettings } from "./types";

const PORTS = { tls: 465, starttls: 587, none: 25 };

/** How the server sends mail. A test can be sent before anything is saved. */
export function MailPage({ server }: { server: MailServer }) {
  const t = useTranslations("mail");
  const { answer, retry, show } = useAnswer(() => server.load(), "mail");
  return (
    <div className="mx-auto grid max-w-2xl gap-5">
      <div><h1 className="text-title">{t("title")}</h1><p className="mt-1 text-body text-muted">{t("note")}</p></div>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>}
      {answer?.ok && <Form saved={answer.value} server={server} onSaved={(value) => show({ ok: true, value })} />}
    </div>
  );
}

function Form({ saved, server, onSaved }: { saved: MailSettings | null; server: MailServer; onSaved: (settings: MailSettings) => void }) {
  const t = useTranslations("mail"), ago = useAgo();
  const { account: you } = useApp();
  const [host, setHost] = useState(saved?.host ?? ""), [port, setPort] = useState(String(saved?.port ?? PORTS.starttls)), [security, setSecurity] = useState<MailSettings["security"]>(saved?.security ?? "starttls");
  const [account, setAccount] = useState(saved?.account ?? ""), [password, setPassword] = useState(""), [from, setFrom] = useState(saved?.from ?? ""), [linkAddress, setLinkAddress] = useState(saved?.linkAddress ?? "");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [told, setTold] = useState<"saved" | "sent" | MailProblem | null>(null);
  const complete = !!(host.trim() && Number(port) > 0 && from.trim() && linkAddress.trim());
  const change = (): MailChange => ({ host: host.trim(), port: Number(port), security, account: account.trim(), from: from.trim(), linkAddress: linkAddress.trim(), ...(password && { password }) });
  async function run(what: "save" | "test") {
    if (busy) return;
    setBusy(what);
    setTold(null);
    if (what === "save") {
      const answer = await server.save(change());
      if (answer.ok) { setPassword(""); onSaved(answer.value); }
      setTold(answer.ok ? "saved" : answer.problem);
    } else {
      const answer = await server.test(change());
      setTold(answer.ok ? "sent" : answer.problem);
    }
    setBusy(null);
  }
  // What was said is about the values as they were. The fields tell the form by themselves, this one does not.
  const secure = (next: MailSettings["security"]) => { setTold(null); if (Number(port) === PORTS[security]) setPort(String(PORTS[next])); setSecurity(next); };
  return (
    <form className="grid gap-6 rounded-card border border-line bg-surface p-5" onChange={() => setTold(null)} onSubmit={(event: FormEvent) => { event.preventDefault(); void run("save"); }}>
      {!saved && <Notice tone="warning">{t("notSet")}</Notice>}
      <section className="grid gap-4"><h2 className="text-heading">{t("serverTitle")}</h2>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]"><Field label={t("host")}>{(id) => <Input id={id} value={host} placeholder="smtp.example.com" onChange={(event) => setHost(event.target.value)} />}</Field><Field label={t("port")}>{(id) => <Input id={id} inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value.replace(/\D/g, ""))} />}</Field></div>
        <div className="grid gap-1.5"><p className="text-control font-semibold">{t("security")}</p><Select aria-label={t("security")} className="w-full" value={security} onChange={secure} options={(["starttls", "tls", "none"] as const).map((value) => ({ value, label: t(`securities.${value}`) }))} />{security === "none" && <Notice tone="warning">{t("noneNote")}</Notice>}</div>
        <Field label={t("account")} note={t("accountNote")}>{(id) => <Input id={id} autoComplete="off" value={account} onChange={(event) => setAccount(event.target.value)} />}</Field>
        <Field label={t("password")} note={t(saved?.passwordSet ? "passwordKept" : "passwordNote")}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />}</Field>
      </section>
      <section className="grid gap-4"><h2 className="text-heading">{t("messageTitle")}</h2>
        <Field label={t("from")}>{(id) => <Input id={id} type="email" value={from} placeholder="cognee@example.com" onChange={(event) => setFrom(event.target.value)} />}</Field>
        <Field label={t("linkAddress")} note={t("linkNote")}>{(id) => <Input id={id} type="url" value={linkAddress} placeholder="https://example.com" onChange={(event) => setLinkAddress(event.target.value)} />}</Field>
      </section>
      {told && <Notice tone={told === "saved" || told === "sent" ? "success" : "danger"}>{told === "saved" ? t("saved") : told === "sent" ? t("sent", { email: you.email }) : t(`problems.${told}`)}</Notice>}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-5"><Button type="submit" variant="primary" busy={busy === "save"} disabled={!complete}>{t("save")}</Button><Button busy={busy === "test"} disabled={!complete} onClick={() => void run("test")}>{t("test")}</Button>{saved?.changed && <p className="text-caption text-muted">{t("changed", { email: saved.changed.byEmail, time: ago(saved.changed.at) })}</p>}</div>
    </form>
  );
}
