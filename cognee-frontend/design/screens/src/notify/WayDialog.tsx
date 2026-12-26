import { Button, Checkbox, Dialog, Input, Notice, Select } from "@cognee-ui/core";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useNotifyChange } from "./parts";
import type { Fill, Found, NotifyServer, NotifySettings, ReadCall, Tool, ToolCall, Way, WayChange } from "./types";

const POST = ["title", "text", "link", "team", "person", "fixed"] as const, CLOSE = ["ticket", "decision", ...POST] as const, READ = ["ticket", "fixed"] as const, TELL = ["ticket", "notice", "fixed"] as const;
const USES = { post: POST, close: CLOSE, read: READ, tell: TELL };
type Use = keyof typeof USES;
/** A first guess from the name of an argument, so that most of a form is filled. */
function guess(name: string, use: Use): Fill {
  if (use !== "post" && /id|key|ticket|issue|thread/i.test(name)) return { from: "ticket" };
  if (use === "read") return { from: "fixed", value: "" };
  if (/title|subject|summary/i.test(name)) return { from: "title" };
  if (/body|text|message|description|comment|content/i.test(name)) return { from: use === "close" ? "decision" : use === "tell" ? "notice" : "text" };
  return /url|link/i.test(name) ? { from: "link" } : { from: "fixed", value: "" };
}
const callOf = (tool: Tool, use: Use): ToolCall => ({ tool: tool.name, fills: Object.fromEntries(tool.params.filter(({ required }) => required).map(({ name }) => [name, guess(name, use)])) });
const isFilled = (call: ToolCall, tools: Tool[]) => (tools.find(({ name }) => name === call.tool)?.params ?? []).every(({ name, required }) => { const fill = call.fills[name]; return fill ? fill.from !== "fixed" || !!fill.value.trim() || !required : !required; });

function ToolForm({ call, tools, use, onChange }: { call: ToolCall; tools: Tool[]; use: Use; onChange: (call: ToolCall) => void }) {
  const t = useTranslations("notify");
  const tool = tools.find(({ name }) => name === call.tool);
  const set = (name: string, fill: Fill | null) => { const { [name]: _, ...rest } = call.fills; onChange({ ...call, fills: fill ? { ...rest, [name]: fill } : rest }); };
  if (!tool) return <Notice tone="danger">{t("toolGone", { tool: call.tool })}</Notice>;
  return (
    <ul aria-label={t("fillsOf", { tool: tool.name })} className="grid gap-3 rounded-card bg-sunken p-4">
      {tool.params.map(({ name, required, about }) => {
        const fill = call.fills[name];
        return (
          <li key={name} className="grid gap-1.5">
            <p className="break-words text-control"><span className="font-mono font-semibold">{name}</span>{!required && <span className="text-muted"> · {t("optional")}</span>}{about && <span className="block text-caption text-muted">{about}</span>}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Select aria-label={t("fillFor", { name })} className="w-full" value={fill?.from ?? "none"} onChange={(from: Fill["from"] | "none") => set(name, from === "none" ? null : from === "fixed" ? { from, value: "" } : { from })} options={[...(required ? [] : [{ value: "none" as const, label: t("fills.none") }]), ...USES[use].map((value) => ({ value, label: t(`fills.${value}`) }))]} />
              {fill?.from === "fixed" && <Input aria-label={t("valueFor", { name })} value={fill.value} placeholder={t("value")} onChange={(event) => set(name, { from: "fixed", value: event.target.value })} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Chooses one field of what a tool gave back, with the value it had. */
function FieldSelect({ label, found, value, onChange }: { label: string; found: Found[]; value: string; onChange: (path: string) => void }) {
  const t = useTranslations("notify");
  const known = !value || found.some(({ path }) => path === value) ? found : [{ path: value, value: "" }, ...found];
  return <div className="grid min-w-0 gap-1.5"><p className="text-control font-semibold">{label}</p><Select aria-label={label} className="w-full min-w-0 [&>span]:truncate" value={value || "-"} onChange={onChange} options={[...(value ? [] : [{ value: "-", label: t("pickField") }]), ...known.map((one) => ({ value: one.path, label: one.value ? `${one.path}: ${one.value.slice(0, 40)}` : one.path }))]} /></div>;
}

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <section className="grid gap-3 border-t border-line pt-5"><div><h3 className="text-control font-semibold">{title}</h3>{note && <p className="text-caption text-muted">{note}</p>}</div>{children}</section>;
}

/** Registers an MCP server: where it is, which of its tools takes the messages, and what happens with the ticket afterwards. */
export function WayDialog({ way, server, scope, onSaved, onClose }: { way: Way | null; server: NotifyServer; scope: "server" | "team"; onSaved: (settings: NotifySettings) => void; onClose: () => void }) {
  const t = useTranslations("notify"), tTicket = useTranslations("ticket");
  const [name, setName] = useState(way?.name ?? ""), [address, setAddress] = useState(way?.address ?? ""), [credential, setCredential] = useState("");
  const [tools, setTools] = useState<Tool[] | null>(null);
  const [post, setPost] = useState<ToolCall | null>(way?.post ?? null), [close, setClose] = useState<ToolCall | null>(way?.close ?? null);
  const [ticketAt, setTicketAt] = useState(way?.ticketAt ?? ""), [read, setRead] = useState<Omit<ReadCall, "tell"> | null>(way?.read ?? null), [tell, setTell] = useState<ToolCall | null>(way?.read?.tell ?? null), [answers, setAnswers] = useState(!!way?.read);
  /** What the tools gave back when they were tried here. */
  const [sent, setSent] = useState<Found[] | null>(null), [seen, setSeen] = useState<Found[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const { busy, problem, run } = useNotifyChange();
  const sameAddress = address.trim() === way?.address;
  const at = { ...(way && { id: way.id }), address: address.trim(), ...(credential && { credential }) };
  const readers = tools?.filter(({ reads }) => reads !== false) ?? [];
  const ticket = sent?.find(({ path }) => path === ticketAt)?.value;
  const emails = seen?.filter(({ value }) => /^[^@\s]+@[^@\s]+$/.test(value.trim())) ?? [];
  const canSend = !!name.trim() && !!tools && !!post && isFilled(post, tools);
  const needsTicket = !!close || answers;
  const ready = canSend && (!close || isFilled(close, tools!)) && (!needsTicket || !!ticketAt) && (!answers || (!!read && isFilled(read, tools!) && !!read.emailAt && !!read.textAt && !!tell && isFilled(tell, tools!)));
  const change = (): WayChange => ({ ...at, name: name.trim(), post: post!, ticketAt: ticketAt || null, close, read: answers && read && tell ? { ...read, tell } : null });
  const moved = () => { setTools(null); setSent(null); setSeen(null); };
  const posting = (call: ToolCall | null) => { setPost(call); setSent(null); setSeen(null); setTicketAt(""); };
  const reading = (call: ToolCall | null) => { setRead(call && { ...call, emailAt: "", textAt: "" }); setSeen(null); };
  const choices = (all: Tool[]) => all.map((one) => ({ value: one.name, label: one.name }));
  const find = (value: string) => tools!.find((one) => one.name === value);
  const picked = (value: string, use: Use) => { const tool = find(value); return tool ? callOf(tool, use) : null; };
  const tryRead = () => void run(() => server.tryRead({ ...at, name: name.trim(), post: post!, ticketAt, close, read: null }, { tool: read!.tool, fills: read!.fills }, ticket!), (found) => {
    setSeen(found);
    const emailAt = found.find(({ value }) => /^[^@\s]+@[^@\s]+$/.test(value.trim()))?.path ?? "";
    const textAt = found.find(({ path }) => path !== emailAt && /body|text|message|comment|content/i.test(path.split(".").at(-1)!))?.path ?? "";
    setRead((now) => now && { ...now, emailAt, textAt });
  });
  return (
    <Dialog title={way ? t("editTitle", { name: way.name }) : t("addTitle")} closeLabel={t("cancel")} onClose={onClose}
      footer={removing ? <><Button onClick={() => setRemoving(false)}>{t("keep")}</Button><Button variant="danger" busy={busy} onClick={() => void run(() => server.removeWay(way!.id), onSaved)}>{t("remove")}</Button></>
        : <>{way && <Button className="mr-auto" onClick={() => setRemoving(true)}>{t("remove")}…</Button>}<Button onClick={onClose}>{t("cancel")}</Button>{tools ? <Button variant="primary" busy={busy} disabled={!ready} onClick={() => void run(() => server.saveWay(change()), onSaved)}>{t("save")}</Button> : <Button variant="primary" busy={busy} disabled={!address.trim()} onClick={() => void run(() => server.tools(at), setTools)}>{t("loadTools")}</Button>}</>}>
      {removing ? <p className="text-body">{t("removeNote", { name: way!.name })}</p> : (
        <div className="grid gap-5">
          {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
          <Field label={t("name")} note={t("nameNote")}>{(id) => <Input id={id} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
          <Field label={t("address")} note={scope === "team" ? t("addressTeam") : undefined}>{(id) => <Input id={id} type="url" value={address} placeholder="https://example.com/mcp" onChange={(event) => { setAddress(event.target.value); moved(); }} />}</Field>
          <Field label={t("credential")} note={t(!way?.credentialSet ? "credentialNote" : sameAddress ? "credentialKept" : "credentialAgain")}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={credential} onChange={(event) => { setCredential(event.target.value); moved(); }} />}</Field>
          {tools && (
            <>
              <Part title={t("post")}>
                <Select aria-label={t("post")} className="w-full" value={post?.tool ?? "-"} onChange={(value) => posting(picked(value, "post"))} options={[...(post ? [] : [{ value: "-", label: t("pickTool") }]), ...choices(tools)]} />
                {post && <ToolForm call={post} tools={tools} use="post" onChange={(call) => posting(call)} />}
                <div className="flex flex-wrap items-center gap-3"><Button disabled={!canSend} busy={busy} onClick={() => void run(() => server.test(change()), (found) => { setSent(found); setSeen(null); })}>{t("test")}</Button>{sent && <p role="status" className="text-control text-success">{t("sent")}</p>}</div>
                {(sent?.length || ticketAt) ? <FieldSelect label={t("ticketAt")} found={sent ?? []} value={ticketAt} onChange={(path) => { setTicketAt(path); setSeen(null); }} /> : null}
                {needsTicket && !ticketAt && <Notice tone="warning">{t(sent?.length === 0 ? "noTicket" : "testFirst")}</Notice>}
              </Part>
              <Part title={t("close")} note={t("closeNote")}>
                <Select aria-label={t("close")} className="w-full" value={close?.tool ?? "-"} onChange={(value) => setClose(picked(value, "close"))} options={[{ value: "-", label: t("nothing") }, ...choices(tools)]} />
                {close && <ToolForm call={close} tools={tools} use="close" onChange={setClose} />}
              </Part>
              <Part title={t("answers")} note={t("answersNote")}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-control"><Checkbox aria-label={t("answersOn")} checked={answers} disabled={readers.length === 0} onCheckedChange={(on) => setAnswers(on === true)} />{t("answersOn")}</label>
                {readers.length === 0 && <Notice tone="info">{t("noReader")}</Notice>}
                {answers && (
                  <>
                    <p className="text-control font-semibold">{t("reader")}</p><Select aria-label={t("reader")} className="w-full" value={read?.tool ?? "-"} onChange={(value) => reading(picked(value, "read"))} options={[...(read ? [] : [{ value: "-", label: t("pickTool") }]), ...choices(readers)]} />
                    {read && <ToolForm call={read} tools={tools} use="read" onChange={reading} />}
                    {read && <div className="grid justify-items-start gap-2"><p className="text-caption text-muted">{t("tryReadNote")}</p><Button disabled={!ticket || !isFilled(read, tools)} busy={busy} onClick={tryRead}>{t("tryRead")}</Button></div>}
                    {seen && (seen.length === 0 ? <Notice tone="warning">{t("noAnswers")}</Notice> : emails.length === 0 ? <Notice tone="danger">{t("noEmail")}</Notice> : null)}
                    {read && (emails.length > 0 || (!seen && read.emailAt)) && <div className="grid gap-3"><FieldSelect label={t("emailAt")} found={emails} value={read.emailAt} onChange={(emailAt) => setRead({ ...read, emailAt })} /><FieldSelect label={t("textAt")} found={seen ?? []} value={read.textAt} onChange={(textAt) => setRead({ ...read, textAt })} /></div>}
                    <div className="grid gap-2"><p className="text-control font-semibold">{t("tell")}</p><p className="text-caption text-muted">{t("tellNote")}</p><Select aria-label={t("tell")} className="w-full" value={tell?.tool ?? "-"} onChange={(value) => setTell(picked(value, "tell"))} options={[...(tell ? [] : [{ value: "-", label: t("pickTool") }]), ...choices(tools)]} />{tell && <ToolForm call={tell} tools={tools} use="tell" onChange={setTell} />}</div>
                    <div className="grid gap-1 rounded-card bg-sunken p-4 text-control"><p className="font-semibold">{t("lineTitle")}</p><p>{tTicket("howTo")}</p></div>
                  </>
                )}
              </Part>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
