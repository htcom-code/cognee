import { Button, ChoiceCards, cn, Input, Notice, Select } from "@cognee-ui/core";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useAgo } from "../shell/time";
import { isWhole, type McpForm } from "./form";
import { McpFailed } from "./parts";
import type { Bring, Called, McpProblem, McpTool, More } from "./types";

const EMPTY: Bring = { list: { tool: "", fixed: {}, idAt: "", titleAt: "", changedAt: "", more: { how: "none" } }, read: { tool: "", fixed: {}, idParam: "", textAt: "" }, pick: null };
const last = (path: string) => path.split(".").at(-1) ?? path;
/** A first choice from the names of the places, so that a person only has to look whether it is right. */
const like = ({ found }: Called, name: RegExp) => found.find(({ path }) => name.test(last(path)))?.path ?? "";

/** Calls one tool and keeps what came, so that places are chosen by what stands in them. */
function useCall(form: McpForm) {
  const [called, setCalled] = useState<Called | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<McpProblem | null>(null);
  return { called, busy, problem, forget: () => setCalled(null), async run(tool: string, values: Record<string, string>) {
    setBusy(true); setProblem(null);
    const said = await form.call(tool, values);
    setBusy(false);
    if (said.ok) { setCalled(said.value); return said.value; }
    setProblem(said.problem);
    return null;
  } };
}

function ToolSelect({ label, value, tools, none, onChange }: { label: string; value: string; tools: McpTool[]; none?: string; onChange: (name: string) => void }) {
  const t = useTranslations("mcp"), gone = value !== "" && !tools.some(({ name }) => name === value);
  return <Select aria-label={label} align="start" className="w-full" value={value || "-"} otherwise={gone ? t("goneTool", { tool: value }) : t("chooseTool")} onChange={(name) => onChange(name === "-" ? "" : name)} options={[...(none ? [{ value: "-", label: none }] : []), ...tools.map(({ name, about }) => ({ value: name, label: name, note: about ?? undefined }))]} />;
}

/** Where something stands. Each place is shown with what the first document has there. */
function PlaceSelect({ label, value, called, none, onChange }: { label: string; value: string | null; called: Called | null; none?: string; onChange: (path: string | null) => void }) {
  const t = useTranslations("mcp"), found = called?.found ?? [], known = !value || found.some(({ path }) => path === value) ? found : [{ path: value, value: "" }, ...found];
  return <div className="grid min-w-0 gap-1.5"><p className="text-control">{label}</p><Select aria-label={label} align="start" className="w-full" value={value === null ? "-" : value || "?"} otherwise={t(called ? "choosePlace" : "callFirst")} disabled={known.length === 0} onChange={(path) => onChange(path === "-" ? null : path)} options={[...known.map((one) => ({ value: one.path, label: one.value ? one.value.slice(0, 60) : one.path, note: one.value ? one.path : undefined })), ...(none ? [{ value: "-", label: none }] : [])]} /></div>;
}
const ParamSelect = ({ label, tool, value, none, onChange }: { label: string; tool: McpTool | undefined; value: string; none?: string; onChange: (name: string) => void }) => {
  const t = useTranslations("mcp");
  return <div className="grid min-w-0 gap-1.5"><p className="text-control">{label}</p><Select aria-label={label} align="start" className="w-full" value={value || "-"} otherwise={t("choosePlace")} onChange={(name) => onChange(name === "-" ? "" : name)} options={[...(none ? [{ value: "-", label: none }] : []), ...(tool?.params ?? []).map(({ name }) => ({ value: name, label: name }))]} /></div>;
};

function Question({ number, title, note, done, children }: { number: number; title: string; note: string; done: boolean; children: ReactNode }) {
  return <li className="grid gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0"><div className="flex items-start gap-3"><span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full text-caption font-semibold", done ? "bg-success-soft text-success" : "border border-line-strong")}>{number}</span><div className="min-w-0"><h3 className="text-control font-semibold">{title}</h3><p className="max-w-prose text-caption text-muted">{note}</p></div></div><div className="grid min-w-0 gap-3 sm:pl-9">{children}</div></li>;
}

/** Values a tool will not work without and that are the same every time. */
function Fixed({ tool, except, fixed, onChange }: { tool: McpTool | undefined; except: string[]; fixed: Record<string, string>; onChange: (fixed: Record<string, string>) => void }) {
  const t = useTranslations("mcp"), needed = tool?.params.filter(({ name, required }) => (required || name in fixed) && !except.includes(name)) ?? [];
  return needed.map(({ name }) => <Field key={name} label={t("fixed", { name })} note={t("fixedNote")}>{(id) => <Input id={id} value={fixed[name] ?? ""} onChange={(event) => onChange({ ...fixed, [name]: event.target.value })} />}</Field>);
}

function Questions({ form, bring }: { form: McpForm; bring: Bring }) {
  const t = useTranslations("mcp"), { readers, wish } = form, { list, read, pick } = bring, name = wish.name.trim() || t("thatServer");
  const listed = useCall(form), text = useCall(form), parts = useCall(form), find = (tool: string | undefined) => readers.find((one) => one.name === tool);
  const setList = (change: Partial<Bring["list"]>) => form.bring({ ...bring, list: { ...list, ...change } }), setRead = (change: Partial<Bring["read"]>) => form.bring({ ...bring, read: { ...read, ...change } });
  const { more } = list, first = listed.called?.found.find(({ path }) => path === list.idAt)?.value;
  async function callList() { const now = await listed.run(list.tool, list.fixed); if (now) setList({ idAt: list.idAt || like(now, /^(id|key|uuid|slug)$/i), titleAt: list.titleAt || like(now, /title|heading|subject|^name$/i), changedAt: list.changedAt || like(now, /updated|modified|changed/i) || null }); }
  async function callText() { const now = await text.run(read.tool, { ...read.fixed, [read.idParam]: first ?? "" }); if (now) setRead({ textAt: read.textAt || like(now, /text|body|content|markdown/i) }); }
  async function callParts() { if (!pick) return; const now = await parts.run(pick.tool, {}); if (now) form.bring({ ...bring, pick: { ...pick, idAt: pick.idAt || like(now, /^(id|key|uuid|slug)$/i), nameAt: pick.nameAt || like(now, /name|title/i) } }); }
  const how = (value: More["how"]) => setList({ more: value === "none" ? { how: "none" } : value === "skip" ? { how: "skip", skipParam: find(list.tool)?.params.find((one) => /offset|skip/i.test(one.name))?.name ?? "", sizeParam: find(list.tool)?.params.find((one) => /limit|size/i.test(one.name))?.name ?? null, size: 100 } : { how: "mark", markParam: find(list.tool)?.params.find((one) => /cursor|after|token|next/i.test(one.name))?.name ?? "", markAt: listed.called ? like(listed.called, /next|cursor|token/i) : "" } });
  return (
    <ol className="grid gap-4 rounded-card border border-line p-4">
      <Question number={1} title={t("ask.list")} note={t("ask.listNote", { name })} done={!!find(list.tool) && !!list.idAt && !!list.titleAt}>
        <div className="flex flex-wrap gap-2"><div className="min-w-0 flex-1 basis-56"><ToolSelect label={t("ask.list")} value={list.tool} tools={readers} onChange={(tool) => { listed.forget(); setList({ tool, fixed: {}, idAt: "", titleAt: "", changedAt: "", more: { how: "none" } }); }} /></div><Button busy={listed.busy} disabled={!find(list.tool)} onClick={() => void callList()}>{t("call")}</Button></div>
        <Fixed tool={find(list.tool)} except={[pick?.param ?? "", more.how === "skip" ? more.skipParam : "", more.how === "mark" ? more.markParam : ""]} fixed={list.fixed} onChange={(fixed) => setList({ fixed })} />
        {listed.problem && <McpFailed problem={listed.problem} name={name} />}
        {listed.called && <p role="status" className="text-control text-muted">{t("came", { count: listed.called.count })}</p>}
        <div className="grid gap-3 sm:grid-cols-3"><PlaceSelect label={t("ask.title")} value={list.titleAt} called={listed.called} onChange={(path) => setList({ titleAt: path ?? "" })} /><PlaceSelect label={t("ask.id")} value={list.idAt} called={listed.called} onChange={(path) => setList({ idAt: path ?? "" })} /><PlaceSelect label={t("ask.changed")} value={list.changedAt} called={listed.called} none={t("noPlace")} onChange={(changedAt) => setList({ changedAt })} /></div>
        {list.changedAt === null && <Notice tone="info">{t("noChanged")}</Notice>}
      </Question>
      <Question number={2} title={t("ask.more")} note={t("ask.moreNote")} done>
        <Select aria-label={t("ask.more")} align="start" className="w-full" value={more.how} onChange={how} options={(["skip", "mark", "none"] as const).map((value) => ({ value, label: t(`mores.${value}`), note: t(`moreNotes.${value}`) }))} />
        {more.how === "skip" && <div className="grid gap-3 sm:grid-cols-3"><ParamSelect label={t("skipParam")} tool={find(list.tool)} value={more.skipParam} onChange={(skipParam) => setList({ more: { ...more, skipParam } })} /><ParamSelect label={t("sizeParam")} tool={find(list.tool)} value={more.sizeParam ?? ""} none={t("noPlace")} onChange={(param) => setList({ more: { ...more, sizeParam: param || null } })} />{more.sizeParam && <Field label={t("size")}>{(id) => <Input id={id} type="number" min={1} value={more.size} onChange={(event) => setList({ more: { ...more, size: Math.max(1, Number(event.target.value)) } })} />}</Field>}</div>}
        {more.how === "mark" && <div className="grid gap-3 sm:grid-cols-2"><PlaceSelect label={t("markAt")} value={more.markAt} called={listed.called} onChange={(path) => setList({ more: { ...more, markAt: path ?? "" } })} /><ParamSelect label={t("markParam")} tool={find(list.tool)} value={more.markParam} onChange={(markParam) => setList({ more: { ...more, markParam } })} /></div>}
        {more.how === "none" && <Notice tone="info">{t("noMore")}</Notice>}
      </Question>
      <Question number={3} title={t("ask.read")} note={t("ask.readNote")} done={!!find(read.tool) && !!read.textAt}>
        <div className="flex flex-wrap gap-2"><div className="min-w-0 flex-1 basis-56"><ToolSelect label={t("ask.read")} value={read.tool} tools={readers} onChange={(tool) => { text.forget(); setRead({ tool, fixed: {}, idParam: find(tool)?.params.find((one) => /id|key/i.test(one.name))?.name ?? "", textAt: "" }); }} /></div><Button busy={text.busy} disabled={!find(read.tool) || !read.idParam || !first} onClick={() => void callText()}>{t("call")}</Button></div>
        {!first && find(read.tool) && !read.textAt && <p className="text-caption text-muted">{t("callListFirst")}</p>}
        {text.problem && <McpFailed problem={text.problem} name={name} />}
        <Fixed tool={find(read.tool)} except={[read.idParam]} fixed={read.fixed} onChange={(fixed) => setRead({ fixed })} />
        <div className="grid gap-3 sm:grid-cols-2"><ParamSelect label={t("idParam")} tool={find(read.tool)} value={read.idParam} onChange={(idParam) => setRead({ idParam })} /><PlaceSelect label={t("ask.text")} value={read.textAt} called={text.called} onChange={(path) => setRead({ textAt: path ?? "" })} /></div>
      </Question>
      <Question number={4} title={t("ask.pick")} note={t("ask.pickNote")} done={!pick || (!!find(pick.tool) && !!pick.idAt && !!pick.param)}>
        <div className="flex flex-wrap gap-2"><div className="min-w-0 flex-1 basis-56"><ToolSelect label={t("ask.pick")} value={pick?.tool ?? ""} tools={readers} none={t("noPick")} onChange={(tool) => { parts.forget(); form.bring({ ...bring, pick: tool ? { tool, idAt: "", nameAt: "", param: "" } : null }); }} /></div>{pick && <Button busy={parts.busy} disabled={!find(pick.tool)} onClick={() => void callParts()}>{t("call")}</Button>}</div>
        {parts.problem && <McpFailed problem={parts.problem} name={name} />}
        {pick && <div className="grid gap-3 sm:grid-cols-3"><PlaceSelect label={t("partName")} value={pick.nameAt} called={parts.called} onChange={(path) => form.bring({ ...bring, pick: { ...pick, nameAt: path ?? "" } })} /><PlaceSelect label={t("partId")} value={pick.idAt} called={parts.called} onChange={(path) => form.bring({ ...bring, pick: { ...pick, idAt: path ?? "" } })} /><ParamSelect label={t("partParam")} tool={find(list.tool)} value={pick.param} onChange={(param) => form.bring({ ...bring, pick: { ...pick, param } })} /></div>}
      </Question>
    </ol>
  );
}

/** Which tools bring the documents. For a service cognee knows it is filled in, and the person only tries it. */
export function BringPart({ form }: { form: McpForm }) {
  const t = useTranslations("mcp"), ago = useAgo(), { wish, checked, bring, tried, busy, problem, readers, gone } = form, now = wish.bring, name = wish.name.trim() || t("thatServer");
  const known = checked?.known && now && isWhole(now) ? checked.known : null, broken = gone.length > 0, [open, setOpen] = useState(false);
  useEffect(() => { if (broken) setOpen(true); }, [broken]);
  if (!checked) return <p className="text-control text-muted">{t("firstCheck")}</p>;
  return (
    <>
      <ChoiceCards aria-label={t("parts.bring")} className="sm:grid-cols-2" value={now ? "bring" : "use"} onChange={(value) => bring(value === "use" ? null : checked.suggest ?? EMPTY)} options={(["bring", "use"] as const).map((value) => ({ value, label: t(`uses.${value}`), note: t(`useNotes.${value}`) }))} />
      {now && readers.length === 0 && <Notice tone="warning">{t("noReaderBring")}</Notice>}
      {now && readers.length > 0 && (
        <>
          {known && !broken ? (
            <div className="grid gap-3 rounded-card bg-sunken p-4">
              <p className="text-control font-semibold">{t("knownTitle", { known })}</p>
              <dl className="grid gap-x-4 gap-y-1 text-control grid-cols-[max-content_minmax(0,1fr)]">{([["filled.list", now.list.tool], ["filled.read", now.read.tool], ...(now.pick ? [["filled.pick", now.pick.tool]] : [])] as ["filled.list" | "filled.read" | "filled.pick", string][]).map(([key, tool]) => <div key={key} className="contents"><dt className="text-muted">{t(key)}</dt><dd className="break-words font-mono">{tool}</dd></div>)}</dl>
              <p className="text-caption text-muted">{t("knownNote")}</p>
              <Button className="justify-self-start" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "hideDetails" : "showDetails")}</Button>
            </div>
          ) : !broken && <Notice tone="info">{t("unknownNote")}</Notice>}
          {(open || !known) && <Questions form={form} bring={now} />}
          <div className="grid gap-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-3"><Button variant={tried ? "secondary" : "primary"} busy={busy === "try"} disabled={!isWhole(now) || broken} onClick={() => void form.tryOut()}>{t(tried ? "tryAgain" : "tryOut")}</Button><p className="min-w-0 flex-1 basis-48 text-control text-muted">{t(isWhole(now) ? "tryNote" : "tryNeeds")}</p></div>
            {problem?.at === "try" && <McpFailed problem={problem.problem} name={name} />}
            {tried && (tried.length === 0 ? <Notice tone="warning">{t("triedNone")}</Notice> : (
              <div className="grid gap-2"><p role="status" className="text-control font-semibold text-success">{t("tried", { count: tried.length })}</p><ul aria-label={t("tryOut")} className="divide-y divide-line rounded-card border border-line bg-surface">{tried.map((one) => <li key={one.title} className="grid gap-0.5 px-4 py-3"><p className="break-words text-control font-semibold">{one.title}</p>{one.changedAt && <p className="text-caption text-muted">{t("changedAgo", { ago: ago(one.changedAt) })}</p>}<p className="line-clamp-2 break-words text-control">{one.start}</p></li>)}</ul><p className="text-caption text-muted">{t("triedNote")}</p></div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
