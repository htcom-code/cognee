import { Badge, Button, Checkbox, ChoiceCards, cn, Input, Notice, Select } from "@cognee-ui/core";
import { useId, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { isAllowed, onlyReads, type McpForm, type Part } from "./form";
import type { McpProblem, McpTool, Whose } from "./types";

/** The picture an administrator gave, or the first letter as for the other services. */
export function McpMark({ of: { name, image }, large }: { of: { name: string; image: string | null }; large?: boolean }) {
  const box = cn("shrink-0 rounded-control bg-sunken", large ? "size-16" : "size-10");
  return image ? <img alt="" src={image} className={cn(box, "object-cover")} /> : <span aria-hidden className={cn(box, "grid place-items-center font-semibold", large ? "text-title" : "text-body")}>{[...name.trim()][0]?.toUpperCase()}</span>;
}

export function McpFailed({ problem, name, action }: { problem: McpProblem; name: string; action?: ReactNode }) {
  const t = useTranslations("mcp");
  return <Notice tone="danger" action={action}>{t(`problems.${problem}`, { name: name.trim() || t("thatServer") })}</Notice>;
}

/** One part of the form with its name, with a sentence about it. */
export function PartBox({ part, children, plain }: { part: Part; children: ReactNode; /** Without a frame of its own. */ plain?: boolean }) {
  const t = useTranslations("mcp.parts");
  return <section aria-label={t(part)} className={cn("grid min-w-0 scroll-mt-20 gap-5", !plain && "rounded-card border border-line bg-surface p-4 sm:p-5")}><div><h2 className="text-heading">{t(part)}</h2><p className="max-w-prose text-control text-muted">{t(`${part}Note`)}</p></div>{children}</section>;
}
export const Group = ({ label, note, children }: { label: string; note?: string; children: ReactNode }) => <div role="group" aria-label={label} className="grid min-w-0 content-start gap-2"><div><p className="text-control font-semibold">{label}</p>{note && <p className="max-w-prose text-caption text-muted">{note}</p>}</div>{children}</div>;

const MOST = 1_048_576;
function ImageField({ form: { wish, imageRemoved, setImage } }: { form: McpForm }) {
  const t = useTranslations("mcp"), field = useRef<HTMLInputElement>(null), [wrong, setWrong] = useState(false);
  function take(file: File | undefined) {
    if (!file) return;
    const fits = ["image/png", "image/jpeg", "image/webp"].includes(file.type) && file.size <= MOST;
    setWrong(!fits);
    if (!fits) return;
    const reader = new FileReader();
    reader.onload = () => setImage(String(reader.result));
    reader.readAsDataURL(file);
  }
  return (
    <Group label={t("image")} note={t(imageRemoved ? "imageNoteRemoved" : "imageNote")}>
      <div className="flex flex-wrap items-center gap-3">
        <McpMark of={wish} large />
        <input ref={field} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label={t("image")} onChange={(event) => { take(event.target.files?.[0]); event.target.value = ""; }} />
        <Button onClick={() => field.current?.click()}>{t(wish.image ? "imageChange" : "imageAdd")}</Button>
        {wish.image && <Button variant="ghost" onClick={() => setImage(null)}>{t("imageRemove")}</Button>}
      </div>
      {wrong && <Notice tone="danger">{t("imageWrong")}</Notice>}
    </Group>
  );
}

export function ServerPart({ form }: { form: McpForm }) {
  const t = useTranslations("mcp"), { wish, set, moved } = form;
  return (
    <>
      <Field label={t("name")} note={t("nameNote")}>{(id) => <Input id={id} maxLength={60} value={wish.name} onChange={(event) => set({ name: event.target.value })} />}</Field>
      <ImageField form={form} />
      <Field label={t("address")} note={t("addressNote")}>{(id) => <Input id={id} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://example.com/mcp" value={wish.address} onChange={(event) => moved({ address: event.target.value })} />}</Field>
    </>
  );
}

/** A key never goes to another address than the one it was given for. */
const keepsKey = ({ source, wish }: McpForm) => source?.keySet === true && wish.address.trim() === source.address && wish.whose === source.whose;

/** How cognee gets in, and as whom. */
export function LoginPart({ form, teams, withCheck = true }: { form: McpForm; teams: { id: string; name: string }[]; withCheck?: boolean }) {
  const t = useTranslations("mcp"), { wish, set, moved, key, setKey } = form;
  const team = teams.find(({ id }) => id === wish.teamId)?.name ?? "", open = wish.signIn === "none";
  return (
    <>
      <Group label={t("signIn")}><ChoiceCards aria-label={t("signIn")} value={wish.signIn} onChange={(signIn) => moved({ signIn, ...(signIn === "none" && { whose: "team" as Whose }) })} options={(["browser", "key", "none"] as const).map((value) => ({ value, label: t(`signIns.${value}`), note: t(`signInNotes.${value}`) }))} /></Group>
      {open ? <Notice tone="info">{t("openNote")}</Notice> : <Group label={t("whose")}><ChoiceCards aria-label={t("whose")} value={wish.whose} onChange={(whose) => set({ whose })} options={(["team", "each"] as const).map((value) => ({ value, label: t(`whoses.${value}`), note: t(`whoseNotes.${value}`) }))} /></Group>}
      {wish.whose === "team" && <Group label={t("team")} note={t("teamNote")}><Select aria-label={t("team")} className="w-full sm:w-72" value={wish.teamId ?? ""} otherwise={t("chooseTeam")} onChange={(teamId) => set({ teamId })} options={teams.map(({ id, name }) => ({ value: id, label: name }))} />{!open && team && <Notice tone="info">{t("teamSees", { team })}</Notice>}</Group>}
      {wish.signIn === "key" && <Field label={t(wish.whose === "team" ? "key" : "keyTry")} note={t(keepsKey(form) ? "keyKept" : wish.whose === "team" ? "keyNote" : "keyTryNote")}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={key} onChange={(event) => setKey(event.target.value)} />}</Field>}
      {withCheck && <CheckLine form={form} />}
    </>
  );
}

/** Looks whether the server answers, and what it offers. */
export function CheckLine({ form }: { form: McpForm }) {
  const t = useTranslations("mcp"), { wish, works, checked, busy, problem, check, tools, key } = form, name = wish.name.trim() || t("thatServer");
  const can = works.server && (wish.whose === "each" || !!wish.teamId) && (wish.signIn !== "key" || !!key || keepsKey(form));
  return (
    <div className="grid gap-3 border-t border-line pt-4">
      {wish.signIn === "browser" && !checked && <p className="max-w-prose text-control text-muted">{t(wish.whose === "team" ? "goesTeam" : "goesEach", { name })}</p>}
      {problem?.at === "check" && <McpFailed problem={problem.problem} name={name} />}
      {checked && <Notice tone="success">{t("checked", { count: tools.length })}{checked.account && <> {t(wish.whose === "team" ? "accountTeam" : "accountEach", { account: checked.account })}</>}</Notice>}
      <div className="flex flex-wrap items-center gap-3"><Button variant={checked ? "secondary" : "primary"} busy={busy === "check"} disabled={!can} onClick={() => void check()}>{t(checked ? "checkAgain" : wish.signIn === "browser" ? "checkLogin" : "check")}</Button>{busy === "check" && <p role="status" className="text-control text-muted">{t(wish.signIn === "browser" ? "leaving" : "checking", { name })}</p>}{!can && !checked && <p className="text-control text-muted">{t(works.server ? "checkNeedsKey" : "checkNeeds")}</p>}</div>
    </div>
  );
}

function ToolLine({ tool, form }: { tool: McpTool; form: McpForm }) {
  const t = useTranslations("mcp"), { wish, setTool, sayReads } = form, allowed = isAllowed(tool, wish), said = tool.reads === null && onlyReads(tool, wish);
  return (
    <li className="grid px-4 py-2">
      <div className="flex flex-wrap items-center justify-end gap-x-3">
        <label className={cn("flex min-h-11 min-w-0 flex-1 basis-44 items-center gap-3 xl:min-h-9", allowed ? "cursor-pointer" : "text-muted")}><Checkbox checked={allowed && wish.tools.includes(tool.name)} disabled={!allowed} onCheckedChange={(on) => setTool(tool.name, on === true)} /><span className="min-w-0 break-words font-mono text-control font-medium">{tool.name}</span>{tool.deletes && <Badge tone="warning">{t("deletes")}</Badge>}</label>
        {tool.reads === null && (said ? <span className="flex flex-wrap items-center justify-end gap-x-2"><Badge tone="selected">{t("saidByYou")}</Badge><Button variant="ghost" aria-label={t("unsayNamed", { tool: tool.name })} onClick={() => sayReads(tool.name, false)}>{t("unsay")}</Button></span> : <Button aria-label={t("sayNamed", { tool: tool.name })} onClick={() => sayReads(tool.name, true)}>{t("say")}</Button>)}
      </div>
      {tool.about && <p className="break-words pl-8 text-caption text-muted">{tool.about}</p>}
    </li>
  );
}

/** What cognee may do there. Nothing is pushed on the administrator: a tool the server says nothing of can be called a reading one. */
export function ToolsPart({ form }: { form: McpForm }) {
  const t = useTranslations("mcp"), { wish, set, setReach, tools, checked } = form, asks = useId();
  if (!checked) return <p className="text-control text-muted">{t("firstCheck")}</p>;
  const kinds = [{ id: "reads" as const, all: tools.filter(({ reads }) => reads === true) }, { id: "silent" as const, all: tools.filter(({ reads }) => reads === null) }, { id: "writes" as const, all: tools.filter(({ reads }) => reads === false) }].filter(({ all }) => all.length > 0);
  const none = tools.every(({ reads }) => reads === false);
  return (
    <>
      <Group label={t("reach")}><ChoiceCards aria-label={t("reach")} className="sm:grid-cols-2" value={wish.reach} onChange={setReach} options={(["read", "write"] as const).map((value) => ({ value, label: t(`reaches.${value}`), note: t(`reachNotes.${value}${wish.whose === "each" ? "Each" : ""}`) }))} /></Group>
      {wish.reach === "write" && <div><label className="flex min-h-11 cursor-pointer items-center gap-3 text-control font-semibold"><Checkbox aria-describedby={asks} checked={wish.asks} onCheckedChange={(on) => set({ asks: on === true })} />{t("asks")}</label><p id={asks} className="max-w-prose pl-8 text-caption text-muted">{t("asksNote")}</p></div>}
      {none && wish.reach === "read" && <Notice tone="info">{t("noReader")}</Notice>}
      {kinds.map(({ id, all }) => (
        <Group key={id} label={t(`kinds.${id}`, { count: all.length })} note={t(id === "reads" ? "kindNotes.reads" : id === "silent" ? wish.reach === "read" ? "kindNotes.silentRead" : "kindNotes.silentWrite" : wish.reach === "read" ? "kindNotes.writesRead" : "kindNotes.writesWrite")}>
          {wish.reach === "write" && all.some(({ deletes }) => deletes) && <p className="max-w-prose text-caption text-muted">{t("deletesNote")}</p>}
          <ul aria-label={t(`kinds.${id}`, { count: all.length })} className="divide-y divide-line rounded-card border border-line bg-surface">{all.map((one) => <ToolLine key={one.name} tool={one} form={form} />)}</ul>
        </Group>
      ))}
      {form.used.length === 0 && !none && <Notice tone="warning">{t("noTool")}</Notice>}
    </>
  );
}
