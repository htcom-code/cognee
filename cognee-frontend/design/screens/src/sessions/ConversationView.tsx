import { Badge, Button, Dialog, Loading, Notice, Popover } from "@cognee-ui/core";
import { ArrowLeft, Ellipsis, Trash2 } from "lucide-react";
import { useState } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { copyOf } from "../search/copy";
import { Answered, cutOf } from "../search/parts";
import { useAnswer, useApp } from "../shell/context";
import { CopyButton } from "../shell/CopyButton";
import { linkButton } from "../shell/link-button";
import { Markdown } from "../shell/Markdown";
import { useAgo, useFresh } from "../shell/time";
import { useMoney } from "./money";
import { StateBadge } from "./SessionsPage";
import type { ConversationDetails, ConversationProblem, ConversationServer, Entry, Step, Turn } from "./types";

/** One conversation from its beginning to its end, with what the agent did in between folded away. */
export function ConversationView({ server, id, onGone }: { server: ConversationServer; id: string; onGone: () => void }) {
  const t = useTranslations("sessions"), s = useTranslations("search"), { Link } = useApp(), { answer, retry, look } = useAnswer(() => server.read(id), id);
  const [earlier, setEarlier] = useState<{ entries: Entry[]; hasEarlier: boolean } | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<ConversationProblem | null>(null), [deleting, setDeleting] = useState(false);
  useFresh(look);
  const one = answer?.ok ? answer.value : null;
  // While it goes on the last ones move, and those that were fetched before stay.
  const entries = [...new Map([...(earlier?.entries ?? []), ...(one?.entries ?? [])].map((entry) => [entry.id, entry])).values()];
  async function more() {
    setBusy(true); setProblem(null);
    const said = await server.earlier(id, entries[0].id);
    setBusy(false);
    if (said.ok) setEarlier({ entries: [...said.value.entries, ...entries], hasEarlier: said.value.hasEarlier }); else setProblem(said.problem);
  }
  const cutLine = (turn: Turn) => { const found = wasFound(turn), cut = found && cutOf(found); return cut ? [s("foundOf", cut)] : []; };
  /** All of it, from its beginning, also what the page has not fetched. Null when some of that did not come. What tools did in between was not said by anybody. */
  async function wholeText() {
    let all = entries;
    for (let before = (earlier ?? one)?.hasEarlier === true; before && all.length > 0;) {
      const said = await server.earlier(id, all[0].id);
      if (!said.ok) return null;
      all = [...said.value.entries, ...all];
      before = said.value.hasEarlier && said.value.entries.length > 0;
    }
    return [`# ${one?.title ?? t("untitled")}`, ...all.flatMap((entry) => entry.kind === "step" ? [] : [`## ${t(entry.kind)}${entry.question ? `: ${entry.question}` : ""}`, ...cutLine(entry), textOf(entry) ?? t("noAnswer")])].join("\n\n");
  }
  return (
    <article className="grid min-w-0 content-start gap-5">
      <Link href="/sessions" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted lg:hidden"><ArrowLeft aria-hidden className="size-4" />{t("back")}</Link>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={answer.problem !== "gone" && answer.problem !== "off" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice> : one && (
        <>
          <Head one={one} whole={entries.some((entry) => entry.kind !== "step") ? wholeText : null} onDelete={() => setDeleting(true)} />
          {!!one.waits && <Notice tone="warning" action={<Link href={`/search/${encodeURIComponent(one.id)}`} className={linkButton(false)}>{t("toWaiting")}</Link>}>{t("waitsNote", { count: one.waits })}</Notice>}
          {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
          {(earlier ?? one).hasEarlier && entries.length > 0 && <Button className="justify-self-center" busy={busy} onClick={() => void more()}>{t("earlier")}</Button>}
          {entries.length === 0 ? <p className="text-control text-muted">{t("nothingKept")}</p> : <ol aria-label={t("course")} className="grid gap-5">{inGroups(entries).map((group) => <li key={group[0].id}>{group[0].kind === "step" ? <Steps steps={group as Step[]} /> : <Said turn={group[0]} datasetId={one.dataset?.id ?? null} />}</li>)}</ol>}
          <Learned one={one} />
        </>
      )}
      {deleting && one && <DeleteConversation server={server} one={one} onClose={() => setDeleting(false)} onGone={onGone} />}
    </article>
  );
}

/** Steps that follow one another stand together. */
export function inGroups(entries: Entry[]): Entry[][] {
  const groups: Entry[][] = [];
  for (const entry of entries) if (entry.kind === "step" && groups.at(-1)?.[0].kind === "step") groups.at(-1)!.push(entry); else groups.push([entry]);
  return groups;
}

/** An answer of a model stands in the turn itself. All else that the search found stands in what was found. */
const wasFound = ({ found }: Turn) => (found && found.way !== "answer" ? found : null);
const textOf = (turn: Turn) => { const found = wasFound(turn); return (found ? copyOf(found) : turn.answer) || null; };

function Head({ one, whole, onDelete }: { one: ConversationDetails; /** Null when nothing was kept. */ whole: (() => Promise<string | null>) | null; onDelete: () => void }) {
  const t = useTranslations("sessions"), { Link } = useApp(), format = useFormatter(), ago = useAgo(), money = useMoney();
  const facts = [one.tool ?? t("unknownTool"), t("began", { at: format.dateTime(new Date(one.startedAt), { dateStyle: "medium", timeStyle: "short" }) }), t("last", { ago: ago(one.lastAt) }), one.model, one.tokens > 0 && t("tokens", { count: one.tokens }), one.cost !== null && one.cost > 0 && money(one.cost)];
  return (
    <header className="flex items-start gap-3">
      <div className="min-w-0 flex-1"><h2 className="break-words text-heading">{one.title ?? t("untitled")}</h2><p className="mt-1 flex flex-wrap items-center gap-2 break-words text-caption text-muted">{facts.filter(Boolean).join(" · ")}<StateBadge state={one.state} /></p>
        {one.dataset && <p className="mt-1 text-control">{t("dataset")} <Link href={`/datasets/${one.dataset.id}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 xl:min-h-0">{one.dataset.name}</Link></p>}
        {whole && <div className="mt-2"><CopyButton variant="secondary" label={t("copy.whole")} failed={t("copy.notAll")} get={whole} /></div>}</div>
      <Menu one={one} onDelete={onDelete} />
    </header>
  );
}

/** The id is only for who goes on with it in an AI tool, so it stands in here. */
function Menu({ one: { sessionId, mayDelete }, onDelete }: { one: ConversationDetails; onDelete: () => void }) {
  const t = useTranslations("sessions"), [open, setOpen] = useState(false);
  return (
    <Popover label={t("menu.open")} open={open} onOpenChange={setOpen} button={<Button variant="ghost" size="icon" aria-label={t("menu.open")}><Ellipsis aria-hidden className="size-5" /></Button>}>
      <div className="grid gap-1 px-3 py-2"><p className="text-control font-semibold">{t("menu.id")}</p><p className="select-all break-all font-code text-control">{sessionId}</p><p className="mb-1 text-caption text-muted">{t("menu.idNote")}</p><CopyButton variant="secondary" label={t("menu.copy")} get={() => sessionId} /></div>
      {mayDelete && <div className="border-t border-line pt-1"><button type="button" onClick={() => { setOpen(false); onDelete(); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-control px-3 text-left text-control hover:bg-sunken xl:min-h-10"><Trash2 aria-hidden className="size-4" />{t("delete")}</button></div>}
    </Popover>
  );
}

function Said({ turn, datasetId }: { turn: Turn; datasetId: string | null }) {
  const t = useTranslations("sessions"), s = useTranslations("search"), format = useFormatter(), found = wasFound(turn), cut = found && cutOf(found);
  return (
    <div className="grid gap-2">
      <p className="text-caption text-muted">{t(turn.kind)} · {format.dateTime(new Date(turn.at), { dateStyle: "short", timeStyle: "short" })}</p>
      {turn.question && <p className="w-fit max-w-prose whitespace-pre-wrap break-words rounded-card bg-selected px-4 py-3 text-body text-on-selected">{turn.question}</p>}
      {found ? <Answered found={found} datasetId={datasetId} /> : turn.answer ? <Markdown text={turn.answer} under={2} breaks className="rounded-card border border-line bg-surface px-4 py-3" /> : turn.kind === "asked" && <p className="text-control text-muted">{t("noAnswer")}</p>}
      {textOf(turn) && <CopyButton label={t(turn.kind === "saved" ? "copy.saved" : found ? "copy.found" : "copy.answer")} note={cut ? s("copy.cut", cut) : undefined} get={() => textOf(turn)} />}
      {(turn.score !== null || turn.feedback) && <p className="flex flex-wrap items-center gap-2 text-control text-muted">{turn.score !== null && <Badge>{t("score", { score: turn.score })}</Badge>}<span className="min-w-0 break-words">{turn.feedback}</span></p>}
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const t = useTranslations("sessions"), names = useTranslations("records.calls"), failed = steps.filter(({ ok }) => !ok).length;
  return (
    <details className="rounded-card border border-line bg-sunken px-4">
      <summary className="min-h-11 cursor-pointer content-center text-control">{t("steps", { count: steps.length })}{failed > 0 && <> <Badge tone="danger">{t("stepsFailed", { count: failed })}</Badge></>}</summary>
      <ul className="grid gap-2 pb-3">{steps.map((one) => <li key={one.id} className="text-control"><span className="font-semibold">{names.has(one.tool as "search") ? names(one.tool as "search") : one.tool}</span>{one.query && <span className="ml-2 break-words text-muted">{one.query}</span>}{!one.ok && <span className="block break-words text-danger">{one.error || t("failedStep")}</span>}</li>)}</ul>
    </details>
  );
}

function Learned({ one: { learned, dataset } }: { one: ConversationDetails }) {
  const t = useTranslations("sessions"), ago = useAgo();
  if (!dataset) return null;
  return <p className="border-t border-line pt-4 text-control text-muted">{learned ? t(`learned.${learned.state}`, { ago: ago(learned.at) }) : t("learned.notYet")}</p>;
}

function DeleteConversation({ server, one, onClose, onGone }: { server: ConversationServer; one: ConversationDetails; onClose: () => void; onGone: () => void }) {
  const t = useTranslations("sessions"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<ConversationProblem | null>(null);
  async function go() {
    setBusy(true); setProblem(null);
    const answer = await server.remove(one.id);
    if (answer.ok) return onGone();
    setBusy(false); setProblem(answer.problem);
  }
  return (
    <Dialog title={t("deleteQuestion")} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void go()}>{t("deleteDo")}</Button></>}>
      <div className="grid gap-4">{problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}<p className="break-words text-body font-semibold">{one.title ?? t("untitled")}</p><p className="text-body">{t("deleteNote")}{one.learned?.state === "done" && <> {t("deleteLearned")}</>}</p></div>
    </Dialog>
  );
}
