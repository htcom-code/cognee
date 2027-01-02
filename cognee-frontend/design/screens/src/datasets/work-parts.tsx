import { Badge, Button, cn, Dialog, Input, Loading, Notice, SearchInput, Select, Textarea } from "@cognee-ui/core";
import { FileText, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import { TopicMap } from "./TopicMap";
import type { Dataset } from "./types";
import { FILE_KINDS, MOST_FILES, type Build, type Contents, type DatasetWorkServer, type DocumentPage, type GraphMethod, type GraphMethods, type KeptFiles, type StoredDocument, type WorkAnswer, type WorkProblem } from "./work";

export type Told = WorkProblem | "tooMany" | null;
export interface WorkProps { dataset: Dataset; server: DatasetWorkServer; contents: Contents; onChanged: (contents: Contents) => void }
export const mayEdit = ({ level }: Dataset) => level !== "view";

export function SharedWith({ dataset }: { dataset: Dataset }) {
  const t = useTranslations("datasets");
  if (!dataset.shared) return null;
  const { team, others } = dataset.shared;
  if (team) return <Badge tone="selected">{t("sharedTeam")}</Badge>;
  return <Badge>{others > 0 ? t("sharedOthers", { count: others }) : t("sharedNobody")}</Badge>;
}

/** One open dataset. While the graph is being built it is asked again every few seconds. */
export function useContents(server: DatasetWorkServer, id: string) {
  const asked = useAnswer(() => server.open(id), `contents ${id}`);
  const building = asked.answer?.ok === true && asked.answer.value.build.state === "building", { look } = asked;
  useEffect(() => {
    if (!building) return;
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [building, look]);
  return { ...asked, changed: (value: Contents) => asked.show({ ok: true, value }) };
}

function useWork() {
  const [busy, setBusy] = useState(false), [told, setTold] = useState<{ problem: Told; files: string[]; partly: boolean }>({ problem: null, files: [], partly: false });
  const setProblem = (problem: Told, files: string[] = [], partly = false) => setTold({ problem, files, partly });
  async function run<Value>(ask: () => Promise<WorkAnswer<Value>>, done: (value: Value) => void, onPartly?: () => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) return done(answer.value);
    setProblem(answer.problem, answer.files, answer.partly);
    if (answer.partly) onPartly?.();
  }
  return { busy, ...told, setProblem, run };
}

function Bar({ label, part }: { label: string; part: number }) {
  const percent = Math.round(part * 100);
  return <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-2 block h-2 overflow-hidden rounded-badge bg-line"><span className="block h-full bg-primary" style={{ width: `${percent}%` }} /></span>;
}

const NAMED = 5;
export function Trouble({ told, files = [], partly, rest, mayDelete }: { told: Told; files?: string[]; /** Some may have been added all the same. */ partly?: boolean; /** The others are told of beside it, so it is not said that nothing was added, nor to look. */ rest?: boolean; mayDelete?: boolean }) {
  const t = useTranslations("work.problems"), some = useTranslations("work.partly"), more = files.length - NAMED;
  return told && (
    <Notice tone="danger">
      <span className="block">{(partly || rest) && some.has(told as "tooBig") ? some(told as "tooBig", { kinds: FILE_KINDS.join(" ") }) : t(told, { most: MOST_FILES, kinds: FILE_KINDS.join(" ") })}</span>
      {files.length > 0 && <span className="block break-words font-semibold">{files.slice(0, NAMED).join(", ")}{more > 0 && ` ${t("moreFiles", { count: more })}`}</span>}
      {told === "changed" && <span className="block">{t(mayDelete ? "changedHint" : "changedHintOthers")}</span>}
      {partly && !rest && <span className="block font-semibold">{some("look")}</span>}
    </Notice>
  );
}

/** What the graph is doing, and what a search can answer meanwhile. Says nothing when all is well. */
export function BuildLine({ dataset, server, contents, onChanged }: WorkProps) {
  const t = useTranslations("work"), { busy, problem, run } = useWork(), [asks, setAsks] = useState(false);
  const { state, done, total, answers, reason }: Build = contents.build;
  if (state === "empty" || state === "ready") return null;
  const anew = state === "outdated", mayAnew = dataset.level === "editAndDelete";
  const again = anew ? mayAnew && <Button onClick={() => setAsks(true)}>{t("rebuild")}…</Button> : mayEdit(dataset) && state !== "building" && <Button busy={busy} onClick={() => void run(() => server.rebuild(dataset.id), onChanged)}>{t(state === "failed" ? "buildAgain" : "buildNow")}</Button>;
  return (
    <div className="grid gap-3">
      <Notice tone={state === "failed" ? "danger" : state === "outdated" || state === "behind" ? "warning" : "info"} action={again}>
        <span className="block font-semibold">{t(`build.${state}`, { done, total, missing: total - done })}</span>
        {reason && <span className="block break-words">{reason}</span>}
        <span className="block">{state === "outdated" ? <>{t("build.outdatedNote")}{!mayAnew && <> {t("build.anewWho", { email: dataset.owner.email })}</>}</> : state === "behind" && answers !== "nothing" ? t("build.behindNote") : t(`answers.${answers}`)}</span>
        {state === "building" && <Bar label={t("progress")} part={total ? done / total : 0} />}
      </Notice>
      <Trouble told={problem} />
      {asks && <AnewDialog dataset={dataset} server={server} onDone={(value) => { setAsks(false); onChanged(value); }} onClose={() => setAsks(false)} />}
    </div>
  );
}

/** Says all that is lost before the graph is built from nothing. */
function AnewDialog({ dataset, server, onDone, onClose }: { dataset: Dataset; server: DatasetWorkServer; onDone: (contents: Contents) => void; onClose: () => void }) {
  const t = useTranslations("work"), { busy, problem, run } = useWork();
  return (
    <Dialog title={t("anew.question", { name: dataset.name })} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void run(() => server.buildAnew(dataset.id), onDone)}>{t("anew.do")}</Button></>}>
      <div className="grid gap-4"><Trouble told={problem} /><ul className="grid list-disc gap-1.5 pl-5 text-body"><li>{t("anew.documents", { count: dataset.documentCount })}</li><li>{t("anew.graph")}</li><li>{t("anew.empty")}</li><li>{t("anew.talks")}</li><li>{t("anew.back")}</li></ul></div>
    </Dialog>
  );
}

/** What was chosen and has not arrived. The files are in this browser, so nobody has to look for them again. */
function Kept({ kept, mayAdd, onSend, onDrop }: { kept: KeptFiles; mayAdd: boolean; onSend: () => void; onDrop: () => void }) {
  const t = useTranslations("work.kept"), named = useTranslations("work.problems"), count = kept.names.length, more = count - NAMED;
  return (
    <Notice tone={kept.sending ? "info" : "warning"} action={!kept.sending && <span className="flex flex-wrap gap-2"><Button onClick={onDrop}>{t("drop")}</Button>{mayAdd && <Button variant="primary" onClick={onSend}>{t("send")}</Button>}</span>}>
      <span className="block font-semibold">{t(kept.sending ? "sending" : "left", { count })}</span>
      <span className="block break-words">{kept.names.slice(0, NAMED).join(", ")}{more > 0 && ` ${named("moreFiles", { count: more })}`}</span>
      <span className="block">{t(kept.sending ? "sendingNote" : mayAdd ? "leftNote" : "mayNot")}</span>
    </Notice>
  );
}

/** Files by dropping or choosing, or a text. Counts and kinds are checked before anything is sent. */
export function useAdding({ dataset, server, kept, onKept, onChanged, onPartly }: Omit<WorkProps, "contents"> & { kept?: KeptFiles; /** Looks again at what has not arrived. */ onKept: () => Promise<void>; /** Some may have been added: what is in it has to be read again. */ onPartly: () => void }) {
  const t = useTranslations("work"), { busy, problem, files: refused, partly, setProblem, run } = useWork();
  const [sent, setSent] = useState(0), [writing, setWriting] = useState(false), [over, setOver] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  function send(way: (sent: (part: number) => void) => Promise<WorkAnswer<Contents>>) {
    setSent(0);
    void run(async () => { const answer = await way(setSent); await onKept(); return answer; }, onChanged, onPartly);
  }
  // Another window has sent the last of them.
  const elsewhere = !busy && kept?.sending === true, before = useRef(elsewhere), tell = useRef(onPartly);
  tell.current = onPartly;
  useEffect(() => { if (before.current && !elsewhere && !busy) tell.current(); before.current = elsewhere; }, [elsewhere, busy]);
  function add(files: File[]) {
    if (files.length === 0 || busy) return;
    if (files.length > MOST_FILES) return setProblem("tooMany");
    const wrong = files.map(({ name }) => name).filter((name) => !FILE_KINDS.some((kind) => name.toLowerCase().endsWith(kind)));
    if (wrong.length > 0) return setProblem("wrongKind", wrong);
    send((sent) => server.addFiles(dataset.id, files, sent));
  }
  const drop = !mayEdit(dataset) ? {} : {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); add([...event.dataTransfer.files]); },
  };
  const buttons = mayEdit(dataset) && (
    <span className="flex flex-wrap gap-2">
      <input ref={field} type="file" multiple hidden aria-label={t("addFiles")} accept={FILE_KINDS.join(",")} onChange={(event) => { add([...(event.target.files ?? [])]); event.target.value = ""; }} />
      <Button onClick={() => setWriting(true)}>{t("addText")}</Button>
      <Button variant="primary" busy={busy} onClick={() => field.current?.click()}><Plus aria-hidden className="size-4" />{t("addFiles")}</Button>
    </span>
  );
  const status = (
    <>
      <Trouble told={problem} files={refused} partly={partly} rest={!!kept} mayDelete={dataset.level === "editAndDelete"} />
      {kept && !busy && server.kept && <Kept kept={kept} mayAdd={mayEdit(dataset)} onSend={() => send((sent) => server.kept!.send(dataset.id, sent))} onDrop={() => void server.kept!.drop(dataset.id).then(onKept)} />}
      {busy && <div role="status" className="grid gap-1.5 rounded-card border border-line bg-sunken p-4 text-control"><p className="font-semibold">{t("sending", { percent: Math.round(sent * 100) })}</p><p className="text-muted">{t("sendingNote")}</p><Bar label={t("sendingLabel")} part={sent} /></div>}
    </>
  );
  const dialog = writing && <TextDialog mayDelete={dataset.level === "editAndDelete"} onClose={() => setWriting(false)} add={(name, text) => server.addText(dataset.id, name, text)} onAdded={(contents) => { setWriting(false); onChanged(contents); }} />;
  return { buttons, status, dialog, drop, over };
}

function TextDialog({ mayDelete, add, onAdded, onClose }: { mayDelete: boolean; add: (name: string, text: string) => Promise<WorkAnswer<Contents>>; onAdded: (contents: Contents) => void; onClose: () => void }) {
  const t = useTranslations("work"), id = useId(), { busy, problem, files, run } = useWork();
  const [name, setName] = useState(""), [text, setText] = useState("");
  return (
    <Dialog title={t("addText")} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!name.trim() || !text.trim()} onClick={() => void run(() => add(name.trim(), text), onAdded)}>{t("add")}</Button></>}>
      <div className="grid gap-4">
        <Trouble told={problem} files={files} mayDelete={mayDelete} />
        <div className="grid gap-1.5"><label htmlFor={`${id}n`} className="text-control font-semibold">{t("textName")}</label><Input id={`${id}n`} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></div>
        <div className="grid gap-1.5"><label htmlFor={`${id}t`} className="text-control font-semibold">{t("text")}</label><Textarea id={`${id}t`} rows={8} value={text} onChange={(event) => setText(event.target.value)} /></div>
      </div>
    </Dialog>
  );
}

/** Asks before something is deleted for good. */
export function DeleteDialog({ title, children, go, onGone, onClose }: { title: string; children: ReactNode; go: () => Promise<WorkAnswer<unknown>>; onGone: (value: unknown) => void; onClose: () => void }) {
  const t = useTranslations("work"), { busy, problem, run } = useWork();
  return (
    <Dialog title={title} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void run(go, onGone)}>{t("delete")}</Button></>}>
      <div className="grid gap-4"><Trouble told={problem} />{children}</div>
    </Dialog>
  );
}

export function useSize() {
  const format = useFormatter();
  return (bytes: number) => bytes < 1_000_000 ? format.number(Math.max(1, Math.round(bytes / 1000)), { style: "unit", unit: "kilobyte" }) : format.number(bytes / 1_000_000, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
}

/** The documents, found by name and read page by page. `columns` has the room for a table. */
export function Documents({ columns, buttons, over, ...work }: WorkProps & { columns?: boolean; buttons: ReactNode; over: boolean }) {
  const { dataset, server, contents, onChanged } = work;
  const t = useTranslations("work"), { Link } = useApp(), ago = useAgo(), size = useSize(), { busy, problem, setProblem, run } = useWork();
  const [find, setFind] = useState(""), [found, setFound] = useState<DocumentPage | null>(null);
  const [deleting, setDeleting] = useState<StoredDocument | null>(null);
  const asked = useRef(0);
  const { documents, hasMore } = found ?? contents;
  // The column is there for all lines or for none, so that the others stay below each other.
  const marked = documents.some(({ ready }) => !ready);
  const { total, state } = contents.build, Title = columns ? "h2" : "h3";
  useEffect(() => setFound(null), [contents]);
  async function look(word: string) {
    setFind(word);
    const mine = ++asked.current;
    if (!word.trim()) return setFound(null);
    const answer = await server.documents(dataset.id, { find: word.trim(), after: null });
    if (asked.current !== mine) return;
    if (answer.ok) setFound(answer.value); else setProblem(answer.problem);
  }
  const more = () => void run(() => server.documents(dataset.id, { find: find.trim(), after: documents.at(-1)?.id ?? null }), (next) => setFound({ documents: [...documents, ...next.documents], hasMore: next.hasMore }));
  return (
    <section aria-label={t("documents")} className={cn("grid gap-3 rounded-card", over && "outline-2 outline-dashed outline-offset-4 outline-primary")}>
      <div className="flex flex-wrap items-center gap-3"><Title className="flex-1 text-heading">{t("documents")} <span className="text-control font-normal text-muted">{total}</span></Title>{buttons}</div>
      {total === 0 ? (
        <div className="rounded-card border border-dashed border-line-strong px-6 py-10 text-center"><p className="text-body font-semibold">{t("empty")}</p><p className="mx-auto mt-1 max-w-md text-control text-muted">{mayEdit(dataset) ? t("emptyNote", { kinds: FILE_KINDS.join(" "), most: MOST_FILES }) : t("emptyReader")}</p></div>
      ) : (
        <>
          <SearchInput aria-label={t("find")} placeholder={t("find")} value={find} onChange={(event) => void look(event.target.value)} />
          <Trouble told={problem} />
          {documents.length === 0 ? <p role="status" className="px-4 py-6 text-center text-control text-muted">{t("noneFound", { find })}</p> : (
            <ul aria-label={t("documents")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {documents.map((one) => (
                <li key={one.id} className="flex items-center gap-1 pr-1">
                  <Link href={`/datasets/${dataset.id}/documents/${one.id}`} className={cn("flex min-h-11 min-w-0 flex-1 gap-3 rounded-control px-3 py-2.5", columns && "lg:items-center")}>
                    <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
                    <span className={cn("min-w-0 flex-1", columns && "lg:flex lg:items-center lg:gap-4")}>
                      <span className={cn("block break-words text-control font-medium", columns && "lg:flex-1")}>{one.name}</span>
                      <span className={cn("block text-caption text-muted", columns && "lg:w-56 lg:shrink-0")}>{[one.kind !== "file" && t(`kinds.${one.kind}`), one.bytes !== null && size(one.bytes), ago(one.addedAt)].filter(Boolean).join(" · ")}</span>
                    </span>
                    {marked && (columns || !one.ready) && <span className={cn("shrink-0", columns && "lg:w-32 lg:text-right")}>{!one.ready && <Badge tone={state === "failed" ? "danger" : "warning"}>{t(state === "building" ? "waits" : "notIn")}</Badge>}</span>}
                  </Link>
                  {mayEdit(dataset) && dataset.level === "editAndDelete" && <Button variant="ghost" size="icon" aria-label={t("deleteNamed", { name: one.name })} onClick={() => setDeleting(one)}><Trash2 aria-hidden className="size-4" /></Button>}
                </li>
              ))}
            </ul>
          )}
          {hasMore && <Button className="justify-self-center" busy={busy} onClick={more}>{t("more")}</Button>}
        </>
      )}
      {deleting && <DeleteDialog title={t("deleteQuestion", { name: deleting.name })} go={() => server.removeDocument(dataset.id, deleting.id)} onGone={(value) => { setDeleting(null); setFind(""); onChanged(value as Contents); }} onClose={() => setDeleting(null)}><p className="text-body">{t("deleteDocumentNote")}</p></DeleteDialog>}
    </section>
  );
}

export function Topics({ contents, datasetId, alone }: { contents: Contents; datasetId: string; alone?: boolean }) {
  const t = useTranslations("work"), { Link } = useApp(), { build, topics, topicLinks } = contents, Title = alone ? "h2" : "h3";
  if (build.total === 0) return null;
  return (
    <section aria-label={t("topics")}><Title className="text-heading">{t("topics")}</Title>
      {topics.length > 1 ? <><TopicMap topics={topics} topicLinks={topicLinks} label={t("topics")} /><Link href={`/graph/${datasetId}`} className="inline-flex min-h-11 items-center text-control font-semibold text-primary">{t("inGraph")}</Link></> : <p className="mt-1 text-control text-muted">{t(build.state === "building" || (build.state === "behind" && build.done === 0) ? "topicsLater" : "noTopics")}</p>}
    </section>
  );
}

/** What guides the making of the graph. Each person has their own, so it is for those who may build: to a reader it would tell nothing true. */
export function MethodForm({ dataset, server, onChanged }: Omit<WorkProps, "contents">) {
  const { answer, retry } = useAnswer(() => server.methods(dataset.id), `methods ${dataset.id}`), t = useTranslations("work");
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`, { most: "", kinds: "" })}</Notice>;
  return <Choices saved={answer.value} dataset={dataset} server={server} onChanged={onChanged} />;
}

const METHODS = ["model", "prompt", "ontology"] as const;
function Choices({ saved, dataset, server, onChanged }: { saved: GraphMethods } & Omit<WorkProps, "contents">) {
  const t = useTranslations("work"), { Link } = useApp(), { busy, problem, run } = useWork();
  const first = Object.fromEntries(METHODS.map((one) => [one, saved[one].chosen])) as Record<GraphMethod, string | null>;
  const [kept, setKept] = useState(first), [chosen, setChosen] = useState(first);
  const same = METHODS.every((one) => kept[one] === chosen[one]);
  return (
    <div className="grid gap-4">
      <p className="max-w-prose text-control text-muted">{t("methodNote")}</p>
      {!dataset.owner.isYou && <p className="max-w-prose text-control">{t("methodYours")}</p>}
      <Trouble told={problem} />
      {METHODS.map((one) => (
        <div key={one} className="flex flex-wrap items-center gap-x-6 gap-y-2"><div className="min-w-0 flex-1 basis-60"><p className="text-control font-semibold">{t(`methods.${one}`)}</p><p className="text-caption text-muted">{t(`methodNotes.${one}`)}</p></div>
          <Select aria-label={t(`methods.${one}`)} disabled={busy} value={chosen[one] ?? "-"} onChange={(value) => setChosen({ ...chosen, [one]: value === "-" ? null : value })} options={[{ value: "-", label: t("byItself") }, ...saved[one].choices.map(({ id, name }) => ({ value: id, label: name }))]} /></div>
      ))}
      <Link href="/settings/methods" className="inline-flex min-h-11 items-center justify-self-start text-control font-semibold underline underline-offset-4">{t("toMethods")}</Link>
      <Button className="justify-self-start" variant="primary" busy={busy} disabled={same} onClick={() => void run(() => server.setMethods(dataset.id, chosen), (contents) => { setKept(chosen); onChanged(contents); })}>{t("save")}</Button>
    </div>
  );
}

export function DeleteDataset({ dataset, server, onGone }: { dataset: Dataset; server: DatasetWorkServer; onGone: () => void }) {
  const t = useTranslations("work"), [asks, setAsks] = useState(false);
  if (dataset.level !== "editAndDelete") return null;
  return (
    <section aria-label={t("deleteDataset")} className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line-strong pt-6">
      <div className="min-w-0 flex-1 basis-60"><p className="text-control font-semibold">{t("deleteDataset")}</p><p className="text-caption text-muted">{t("deleteDatasetNote")}</p></div>
      <Button className="border-danger text-danger" onClick={() => setAsks(true)}>{t("deleteDataset")}…</Button>
      {asks && <DeleteDialog title={t("deleteQuestion", { name: dataset.name })} go={() => server.remove(dataset.id)} onGone={onGone} onClose={() => setAsks(false)}><ul className="grid list-disc gap-1.5 pl-5 text-body"><li>{t("deleteAll", { count: dataset.documentCount })}</li><li>{t("deleteShares")}</li><li>{t("deleteForGood")}</li></ul></DeleteDialog>}
    </section>
  );
}
