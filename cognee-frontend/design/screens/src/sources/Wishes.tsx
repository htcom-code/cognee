import { Badge, Button, Input, Notice, Textarea } from "@cognee-ui/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useAgo } from "../shell/time";
import type { SourceAnswer, SourceProblem, Sources, SourcesServer, Wish } from "./types";

interface Props {
  server: SourcesServer;
  all: Sources;
  /** Where an administrator registers an MCP server. Null where the server knows none. */
  registerHref: string | null;
  /** Otherwise the person asks for nothing they could not connect then. */
  mayWrite: boolean;
  onChanged: (all: Sources) => void;
}

/** For a service that is not in the list: everybody tells of it here, and who runs the server reads it and can register an MCP server. */
export function Wishes({ server, all: { wishes, administers }, registerHref, mayWrite, onChanged }: Props) {
  const t = useTranslations("sources"), x = useTranslations("sources.missing"), r = useTranslations("requests");
  const [open, setOpen] = useState(false), [name, setName] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<SourceProblem | null>(null);
  // The form goes away with what had the focus.
  const section = useRef<HTMLElement>(null), [told, setTold] = useState(""), [back, setBack] = useState(0);
  useEffect(() => { if (back) section.current?.querySelector<HTMLElement>("button, a")?.focus(); }, [back]);
  const goBack = () => setBack((times) => times + 1);
  const close = () => { goBack(); setOpen(false); setName(""); setMessage(""); setProblem(null); };
  async function run(what: string, ask: () => Promise<SourceAnswer<Sources>>): Promise<boolean> {
    setBusy(what); setProblem(null);
    const said = await ask();
    setBusy(null);
    if (said.ok) onChanged(said.value); else setProblem(said.problem);
    return said.ok;
  }
  const mayAsk = !administers && mayWrite;
  if (!mayAsk && wishes.length === 0 && !(administers && registerHref)) return null;
  return (
    <section ref={section} aria-label={x("title")} className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
        <div className="min-w-0 flex-1 basis-64"><h2 className="text-heading">{x("title")}</h2>{(mayAsk || (administers && registerHref)) && <p className="mt-0.5 max-w-prose text-control text-muted">{x(administers ? "adminNote" : "note")}</p>}</div>
        {administers ? registerHref && <Register href={registerHref}>{x("register")}</Register> : mayAsk && !open && <Button onClick={() => setOpen(true)}>{x("tell")}</Button>}
      </div>
      {problem && <div className="px-4 pb-4"><Notice tone="danger">{t(`problems.${problem}`)}</Notice></div>}
      {mayAsk && open && (
        <form className="grid gap-4 border-t border-line p-4" onSubmit={async (event) => { event.preventDefault(); if (name.trim() && await run("tell", () => server.wish(name.trim(), message.trim() || null))) { setTold(`${name.trim()}: ${x("sent")}`); close(); } }}>
          <Field label={x("name")}>{(id) => <Input id={id} required autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
          <Field label={r("message")}>{(id) => <Textarea id={id} rows={2} value={message} onChange={(event) => setMessage(event.target.value)} />}</Field>
          <div className="flex flex-wrap justify-end gap-2"><Button onClick={close}>{r("cancel")}</Button><Button type="submit" variant="primary" busy={busy === "tell"} disabled={!name.trim()}>{r("send")}</Button></div>
        </form>
      )}
      {wishes.length > 0 && <ul className="divide-y divide-line border-t border-line">{wishes.map((one) => <li key={one.id}><WishRow wish={one} busy={busy === one.id} onEnd={() => void run(one.id, () => server.endWish(one.id)).then((ended) => { if (ended) { setTold(""); goBack(); } })} /></li>)}</ul>}
      <p role="status" className="sr-only">{told}</p>
    </section>
  );
}

function Register({ href, children }: { href: string; children: ReactNode }) {
  const { Link } = useApp();
  return <Link href={href} className={linkButton(false)}>{children}</Link>;
}

function WishRow({ wish: { name, message, askedAt, email }, busy, onEnd }: { wish: Wish; busy: boolean; onEnd: () => void }) {
  const x = useTranslations("sources.missing"), r = useTranslations("requests"), ago = useAgo();
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex flex-wrap items-center gap-2 text-control font-medium"><span className="min-w-0 break-words">{email === null ? name : x("needs", { email, name })}</span>{email === null && <Badge tone="warning">{x("sent")}</Badge>}</p>
        <p className="text-caption text-muted">{r("askedAt", { time: ago(askedAt) })}</p>
        {message && <p className="mt-1 break-words border-l-2 border-line-strong pl-3 text-control text-muted">{message}</p>}
      </div>
      <Button busy={busy} aria-label={email === null ? r("withdrawNamed", { what: name }) : x("readNamed", { email, name })} onClick={onEnd}>{email === null ? r("withdraw") : x("read")}</Button>
    </div>
  );
}
