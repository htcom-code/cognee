import { Button, Input, Loading, Notice } from "@cognee-ui/core";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useAnswer } from "../shell/context";
import type { ContactProblem, ContactServer } from "./types";

/** Whom the people of this server ask. `onSaved` lets the app renew its help menu at once. */
export function ContactPage({ server, onSaved }: { server: ContactServer; onSaved?: (address: string | null) => void }) {
  const t = useTranslations("contact"), { answer, retry, show } = useAnswer(() => server.load(), "contact");
  return (
    <div className="mx-auto grid max-w-2xl gap-5">
      <div><h1 className="text-title">{t("title")}</h1><p className="mt-1 text-body text-muted">{t("note")}</p></div>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={answer.problem !== "notAllowed" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>
        : <Form saved={answer.value.address} server={server} onSaved={(address) => { show({ ok: true, value: { address } }); onSaved?.(address); }} />}
    </div>
  );
}

function Form({ saved, server, onSaved }: { saved: string | null; server: ContactServer; onSaved: (address: string | null) => void }) {
  const t = useTranslations("contact"), [address, setAddress] = useState(saved ?? ""), [busy, setBusy] = useState(false), [told, setTold] = useState<"saved" | "ended" | ContactProblem | null>(null), next = address.trim();
  async function save() {
    if (busy) return;
    setBusy(true); setTold(null);
    const said = await server.save(next || null);
    setBusy(false);
    if (said.ok) { setAddress(said.value.address ?? ""); onSaved(said.value.address); }
    setTold(said.ok ? said.value.address ? "saved" : "ended" : said.problem);
  }
  return (
    <form className="grid gap-4 rounded-card border border-line bg-surface p-5" onChange={() => setTold(null)} onSubmit={(event: FormEvent) => { event.preventDefault(); if (next !== (saved ?? "")) void save(); }}>
      <Field label={t("address")} note={t("addressNote")}>{(id) => <Input id={id} inputMode="email" autoComplete="off" value={address} placeholder="help@example.com" onChange={(event) => setAddress(event.target.value)} />}</Field>
      {!saved && !told && <Notice tone="info">{t("none")}</Notice>}
      {told && <Notice tone={told === "saved" || told === "ended" ? "success" : "danger"}>{t(told === "saved" || told === "ended" ? told : `problems.${told}`)}</Notice>}
      <Button type="submit" variant="primary" className="justify-self-start" busy={busy} disabled={next === (saved ?? "")}>{t("save")}</Button>
    </form>
  );
}
