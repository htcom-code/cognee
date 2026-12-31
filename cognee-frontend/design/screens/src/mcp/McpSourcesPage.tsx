import { Badge, Button, cn, Dialog, Loading, Notice } from "@cognee-ui/core";
import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useAgo } from "../shell/time";
import { BuiltInServices } from "../sources/BuiltInServices";
import type { SourcesServer } from "../sources/types";
import { BringPart } from "./BringPart";
import { isWhole, PARTS, useMcpForm, type McpForm, type Part } from "./form";
import { LoginPart, McpFailed, McpMark, PartBox, ServerPart, ToolsPart } from "./parts";
import type { Checked, McpAdminServer, McpAnswer, McpProblem, McpSource } from "./types";

type Team = { id: string; name: string };
const HOME = "/settings/sources";

/** How the parts of the form are laid out. */
export interface McpEditorProps { form: McpForm; teams: Team[]; onClose: () => void }
/** Where the list and the one that is open have their place. */
export interface McpLayoutProps {
  /** From the address: "new", one of them, or null for the list. */
  openId: string | null;
  source: McpSource | null;
  /** Says what happened, or why there is nothing to see. */
  state: ReactNode;
  /** Null while it is not known what there is. */
  list: ReactNode | null;
  none: boolean;
  add: ReactNode;
  editor: ReactNode | null;
  /** The services cognee brings along, below the list. Null where they cannot be hidden, and while one is open. */
  services: ReactNode | null;
}
export interface McpSourcesPageProps {
  server: McpAdminServer;
  /** To hide the services cognee brings along. Left out where the server cannot. */
  services?: SourcesServer;
  /** From the address, `/settings/sources/<id>`: "new", one of them, or null for the list. */
  openId: string | null;
  /** From the address, after somebody came back from the sign-in without it. */
  returned?: "refused" | "failed" | null;
  Editor?: ComponentType<McpEditorProps>;
  Layout?: ComponentType<McpLayoutProps>;
}

export const McpPart = ({ part, form, teams, withCheck }: { part: Part; form: McpForm; teams: Team[]; /** The check stands elsewhere if false. */ withCheck?: boolean }) => part === "server" ? <ServerPart form={form} /> : part === "login" ? <LoginPart form={form} teams={teams} withCheck={withCheck} /> : part === "tools" ? <ToolsPart form={form} /> : <BringPart form={form} />;

function Trouble({ form, onCheck }: { form: McpForm; onCheck?: ReactNode }) {
  const t = useTranslations("mcp"), { gone, source, problem, wish } = form;
  return (
    <>
      {source?.state === "draft" && <Notice tone="info">{t("draftNote")}</Notice>}
      {source?.pending && <Notice tone="info">{t("pendingNote")}</Notice>}
      {gone.length > 0 && <Notice tone="danger" action={onCheck}>{t("gone", { count: gone.length, tools: gone.join(", ") })}</Notice>}
      {source?.trouble === "ended" && !form.checked && !source.pending && <Notice tone="danger">{t("endedAdmin", { name: source.name })}</Notice>}
      {problem?.at === "save" && <McpFailed problem={problem.problem} name={wish.name} />}
    </>
  );
}
/** What was chosen before and is not there any more goes, and the places that hung on it have to be chosen again. */
function DropGone({ form }: { form: McpForm }) {
  const t = useTranslations("mcp"), { gone, wish } = form;
  return <Button onClick={() => { const { bring } = wish; form.set({ tools: wish.tools.filter((one) => !gone.includes(one)) }); if (bring) form.bring({ list: gone.includes(bring.list.tool) ? { ...bring.list, tool: "", idAt: "", titleAt: "", changedAt: "" } : bring.list, read: gone.includes(bring.read.tool) ? { ...bring.read, tool: "", textAt: "" } : bring.read, pick: bring.pick && gone.includes(bring.pick.tool) ? null : bring.pick }); }}>{t("dropGone")}</Button>;
}

export const McpSave = ({ form }: { form: McpForm }) => { const t = useTranslations("mcp"); return <Button variant="primary" busy={form.busy === "save"} disabled={!form.ready} onClick={() => void form.save()}>{t(form.source && form.source.state !== "draft" ? "save" : "add")}</Button>; };

/** The first thing that still keeps it from being saved, or what saving ends. */
export function McpMissing({ form }: { form: McpForm }) {
  const t = useTranslations("mcp"), first = PARTS.find((one) => !form.works[one]), { bring } = form.wish, onlyTry = first === "bring" && bring !== null && isWhole(bring) && form.gone.length === 0;
  if (form.ready) return form.ends > 0 ? <p className="min-w-0 flex-1 basis-40 text-control text-warning">{t("endsAccounts", { count: form.ends })}</p> : null;
  return <p className="min-w-0 flex-1 basis-40 text-control text-muted sm:text-right">{onlyTry ? t("missingTry") : t("missing", { part: t(`parts.${first ?? "bring"}`) })}</p>;
}

/** Everything on one page. What needs the server opens below when it has answered. */
function OnOnePage({ form, teams, onClose }: McpEditorProps) {
  const t = useTranslations("mcp");
  return (
    <div className="grid gap-4">
      {PARTS.map((one) => form.checked || one === "server" || one === "login" ? <PartBox key={one} part={one}><McpPart part={one} form={form} teams={teams} /></PartBox>
        : <div key={one} className="rounded-card border border-line px-4 py-3 sm:px-5"><p className="text-control font-semibold text-muted">{t(`parts.${one}`)}</p><p className="text-control text-muted">{t("firstCheck")}</p></div>)}
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-card border border-line bg-surface p-3 shadow-dialog"><McpMissing form={form} /><Button onClick={onClose}>{t("cancel")}</Button><McpSave form={form} /></div>
    </div>
  );
}

function Facts({ source: { whose, teamId, reach, bring, signIn, state, address }, teams }: { source: McpSource; teams: Team[] }) {
  const t = useTranslations("mcp");
  if (state === "draft") return <span className="break-all">{address}</span>;
  return <>{[whose === "team" ? t(signIn === "none" ? "factOpen" : "factTeam", { team: teams.find(({ id }) => id === teamId)?.name ?? "" }) : t("factEach"), t(`reaches.${reach}`), t(bring ? "factBrings" : "factUses")].join(" · ")}</>;
}
function State({ source: { state, trouble } }: { source: McpSource }) {
  const t = useTranslations("mcp");
  return state === "draft" ? <Badge tone="warning">{t("states.draft")}</Badge> : state === "off" ? <Badge>{t("states.off")}</Badge> : trouble ? <Badge tone="danger">{t(`states.${trouble}`)}</Badge> : null;
}

/** All that are registered, one line for each. */
function McpList({ sources, teams, here }: { sources: McpSource[]; teams: Team[]; here: string | null }) {
  const t = useTranslations("mcp"), { Link } = useApp();
  return (
    <ul aria-label={t("title")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
      {sources.map((one) => (
        <li key={one.id}><Link href={`${HOME}/${one.id}`} aria-current={one.id === here ? "page" : undefined} className={cn("flex items-center gap-3 px-4 py-3", one.id === here ? "bg-selected text-on-selected" : "hover:bg-sunken")}>
          <McpMark of={one} />
          <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="min-w-0 break-words text-body font-semibold">{one.name}</span><State source={one} /></span><span className={cn("block text-caption", one.id !== here && "text-muted")}><Facts source={one} teams={teams} /></span></span>
        </Link></li>
      ))}
    </ul>
  );
}

/** Off for a while, or gone for good. */
function Ending({ source, server, onDone }: { source: McpSource; server: McpAdminServer; onDone: (text: string) => void }) {
  const t = useTranslations("mcp"), ago = useAgo(), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<McpProblem | null>(null), { name, accounts, state } = source;
  async function run(what: () => Promise<McpAnswer<null>>, text: string) {
    setBusy(true); setProblem(null);
    const said = await what();
    setBusy(false);
    if (said.ok) onDone(text); else { setAsking(false); setProblem(said.problem); }
  }
  return (
    <section aria-label={t("ending")} className="grid gap-3 border-t border-line pt-4">
      {problem && <McpFailed problem={problem} name={name} />}
      {state !== "draft" && <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><p className="min-w-0 flex-1 basis-60 text-control text-muted">{t(state === "off" ? "onNote" : "offNote")}</p><Button busy={busy} onClick={() => void run(() => server.turn(source.id, state === "off"), t(state === "off" ? "turnedOn" : "turnedOff", { name }))}>{t(state === "off" ? "turnOn" : "turnOff")}</Button></div>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><p className="min-w-0 flex-1 basis-60 text-control text-muted">{t("changedBy", { email: source.changed.byEmail, ago: ago(source.changed.at) })}</p><Button onClick={() => setAsking(true)}>{t("remove")}…</Button></div>
      {asking && <Dialog title={t("removeTitle", { name })} closeLabel={t("close")} onClose={() => setAsking(false)} footer={<><Button onClick={() => setAsking(false)}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void run(() => server.remove(source.id), t("removed", { name }))}>{t("remove")}</Button></>}><p className="text-body">{t("removeNote", { count: accounts })}</p></Dialog>}
    </section>
  );
}

interface EditingProps { server: McpAdminServer; source: McpSource | null; returned: McpProblem | null; teams: Team[]; Editor: ComponentType<McpEditorProps>; onSaved: (name: string) => void; onClose: () => void; onDone: (text: string) => void }
function Editing({ server, source, before, returned, teams, Editor, onSaved, onClose, onDone }: EditingProps & { before: Checked | null }) {
  const form = useMcpForm({ server, source, before, returned, onSaved });
  return <div className="grid min-w-0 gap-5"><Trouble form={form} onCheck={<DropGone form={form} />} /><Editor form={form} teams={teams} onClose={() => { void form.leave().then(onClose); }} />{source && <Ending source={source} server={server} onDone={onDone} />}</div>;
}

/** What the tools were when somebody looked last, so that a change needs no new sign-in. */
function Opened(props: EditingProps & { source: McpSource }) {
  const t = useTranslations("mcp"), { server, source } = props, over = source.trouble === "ended" && source.pending === null, { answer, retry } = useAnswer(async () => over ? { ok: true as const, value: null } : server.tools(source.id), source.id);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  return answer.ok ? <Editing {...props} before={answer.value} /> : <McpFailed problem={answer.problem} name={source.name} action={<Button onClick={retry}>{t("retry")}</Button>} />;
}

/** The MCP servers an administrator has registered as data sources. */
export function McpSourcesPage({ server, services, openId, returned = null, Editor = OnOnePage, Layout = McpOnPages }: McpSourcesPageProps) {
  const t = useTranslations("mcp"), { Link, go } = useApp(), { answer, retry, look } = useAnswer(() => server.list(), "mcp"), [told, setTold] = useState<string | null>(null);
  const all = answer?.ok ? answer.value : null, source = all?.sources.find(({ id }) => id === openId) ?? null;
  useEffect(() => { if (openId) setTold(null); }, [openId]);
  const done = (text: string) => { look(); go(HOME); setTimeout(() => setTold(text)); };
  const common = { server, returned: returned === "failed" ? "unknown" as const : returned, teams: all?.teams ?? [], Editor, onClose: () => { look(); go(HOME); }, onDone: done, onSaved: (name: string) => done(t(source && source.state !== "draft" ? "saved" : "added", { name })) };
  const editor = !openId || !all ? null : openId === "new" ? <Editing key="new" {...common} source={null} before={null} /> : source ? <Opened key={source.id} {...common} source={source} /> : <Notice tone="info">{t("goneSource")}</Notice>;
  const add = <Link href={`${HOME}/new`} className={cn(linkButton(true), "gap-2")}><Plus aria-hidden className="size-4" />{t("addNew")}</Link>;
  const state = <>{told && <Notice tone="success">{told}</Notice>}{!answer ? <Loading>{t("loading")}</Loading> : !answer.ok && <McpFailed problem={answer.problem} name="" action={answer.problem !== "notAllowed" && <Button onClick={retry}>{t("retry")}</Button>} />}</>;
  const list = all && (all.sources.length > 0 ? <McpList sources={all.sources} teams={all.teams} here={openId} /> : <div className="grid justify-items-center gap-3 rounded-card border border-line bg-surface px-6 py-12 text-center"><h2 className="text-heading">{t("noneTitle")}</h2><p className="max-w-prose text-body text-muted">{t("noneNote")}</p>{add}</div>);
  return <Layout openId={openId} source={source} state={state} list={list} none={all?.sources.length === 0} add={add} editor={editor} services={services && !openId && answer && (answer.ok || answer.problem !== "notAllowed") ? <BuiltInServices server={services} /> : null} />;
}

export function McpHead({ add }: { add: ReactNode }) {
  const t = useTranslations("mcp");
  return <header className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1 basis-60"><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")}</p></div>{add}</header>;
}
export function McpToList({ className }: { className?: string }) {
  const t = useTranslations("mcp"), { Link } = useApp();
  return <Link href={HOME} className={cn("flex min-h-11 items-center gap-2 justify-self-start text-control text-muted", className)}><ArrowLeft aria-hidden className="size-4" />{t("toList")}</Link>;
}

/** The list, or the one that is open on a page of its own. */
function McpOnPages({ openId, source, state, list, none, add, editor, services }: McpLayoutProps) {
  const t = useTranslations("mcp");
  return openId ? (
    <article className="mx-auto grid max-w-3xl gap-5">
      <McpToList />
      <header className="flex items-center gap-3">{source && <McpMark of={source} />}<h1 className="min-w-0 break-words text-title">{source ? source.name : t("addTitle")}</h1></header>
      {state}{editor}
    </article>
  ) : <div className="mx-auto grid max-w-3xl gap-5"><McpHead add={list && !none && add} />{state}{list}{services}</div>;
}
