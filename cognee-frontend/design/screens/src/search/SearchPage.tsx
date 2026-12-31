import { Badge, Button, cn, Loading, Notice, Select } from "@cognee-ui/core";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import type { Dataset, DatasetsServer } from "../datasets/types";
import { waitsForYes, WriteApproval, type WriteProps } from "../mcp/WriteApproval";
import { useAnswer, useApp } from "../shell/context";
import { CopyButton } from "../shell/CopyButton";
import { linkButton } from "../shell/link-button";
import { STAYS } from "../shell/stays";
import { useAgo, useFresh } from "../shell/time";
import { AskForm } from "./AskForm";
import { copyOf, documentsOf } from "./copy";
import { Answered, Asked, cutOf, Waiting } from "./parts";
import { useWrites, Writes } from "./Writes";
import type { EarlierSearches, SearchFound, SearchProblem, SearchServer, SearchTalk, SearchTurn, SearchWay } from "./types";

export interface SearchPageProps { server: SearchServer; datasets: DatasetsServer; /** From the address, `/search/<id>`. Null for a new question. */ talkId: string | null; Approval?: ComponentType<WriteProps> }

/** Questions about one dataset, with what the answers come from. What was asked before stands beside it. */
export function SearchPage({ server, datasets, talkId, Approval = WriteApproval }: SearchPageProps) {
  const t = useTranslations("search");
  // One that began here gets its own address with the first answer, and goes on as it is. Once it is left it is read like any other.
  const [made, setMade] = useState<string | null>(null), [round, setRound] = useState(0), before = useRef(talkId);
  useEffect(() => {
    if (made !== null && before.current === made && talkId !== made) { setMade(null); setRound((count) => count + 1); }
    before.current = talkId;
  }, [talkId, made]);
  const id = talkId === made ? null : talkId, list = useAnswer(() => server.talks(null), "talks"), all = useAnswer(() => datasets.list(), "datasets"), none = all.answer?.ok === true && all.answer.value.datasets.length === 0, { look } = all;
  // One may be shared while the person waits here.
  useFresh(useCallback(() => { if (none) look(); }, [none, look]));
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <h1 className="text-title">{t("title")}</h1>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        {!all.answer ? <Loading>{t("loading")}</Loading> : !all.answer.ok ? <Notice tone="danger" action={<Button onClick={all.retry}>{t("retry")}</Button>}>{t(`problems.${all.answer.problem === "nameTaken" ? "unknown" : all.answer.problem}`)}</Notice>
          : all.answer.value.datasets.length === 0 && id === null ? <Nothing reads={!all.answer.value.mayCreate} />
          : <Talk key={`${id} ${round}`} server={server} datasets={all.answer.value.datasets} id={id} Approval={Approval} onAnswer={list.look} onMade={setMade} keeps={!list.answer || list.answer.ok || list.answer.problem !== "off"} onNew={() => { if (talkId === null) setRound((count) => count + 1); }} />}
        <Earlier server={server} asked={list} here={talkId} />
      </div>
    </div>
  );
}

function Nothing({ reads }: { reads: boolean }) {
  const t = useTranslations("search"), { Link } = useApp();
  return <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{t("noDatasets")}</h2><p className="mx-auto mb-4 mt-1 max-w-md text-body text-muted">{t(reads ? "noDatasetsReader" : "noDatasetsNote")}</p><Link href="/datasets" className={linkButton(true)}>{t("toDatasets")}</Link></div>;
}

/** The first one in which there is something to find. */
const startsWith = (all: Dataset[]) => (all.find(({ hasGraph }) => hasGraph) ?? all.find(({ documentCount }) => documentCount > 0) ?? all[0])?.id ?? null;

interface Around { /** Whether the server keeps conversations. */ keeps: boolean; Approval: ComponentType<WriteProps>; onAnswer: () => void; onMade: (id: string) => void; onNew: () => void }

function Talk({ server, datasets, id, ...rest }: { server: SearchServer; datasets: Dataset[]; id: string | null } & Around) {
  const t = useTranslations("search"), { answer, retry } = useAnswer(async () => id === null ? { ok: true as const, value: null } : server.open(id), `talk ${id}`);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Notice tone="danger" action={answer.problem !== "gone" && answer.problem !== "off" && <Button onClick={retry}>{t("retry")}</Button>}>{t(answer.problem === "gone" ? "goneTalk" : `problems.${answer.problem}`)}</Notice>;
  return <Questions server={server} datasets={datasets} saved={answer.value} {...rest} />;
}

/** What is asked right now, or was and got no answer. */
interface Open { question: string; way: SearchWay; stage: "finding" | "answering" | null; answer: string; problem: SearchProblem | "stopped" | null }

function Questions({ server, datasets, saved, keeps, Approval, onAnswer, onMade, onNew }: { server: SearchServer; datasets: Dataset[]; saved: SearchTalk | null } & Around) {
  const t = useTranslations("search"), { Link, go } = useApp();
  const [talkId, setTalkId] = useState(saved?.id ?? null), [turns, setTurns] = useState<SearchTurn[]>(saved?.turns ?? []), [open, setOpen] = useState<Open | null>(null);
  const [chosen, setChosen] = useState(() => saved ? saved.dataset?.id ?? null : startsWith(datasets)), [wanted, setWay] = useState<SearchWay>(saved?.turns.at(-1)?.found.way ?? "answer"), [text, setText] = useState("");
  const here = useRef(true), stop = useRef<AbortController | null>(null), last = useRef<HTMLLIElement>(null), field = useRef<HTMLTextAreaElement>(null);
  // Somebody who goes elsewhere gets the answer all the same: it is kept with the earlier questions.
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const begun = turns.length > 0 || open !== null, dataset = datasets.find((one) => one.id === chosen) ?? null, waiting = open !== null && open.problem === null;
  const way: SearchWay = wanted === "code" && !dataset?.hasCode ? "answer" : wanted, whole = turns.some(({ found }) => copyOf(found) !== null);
  const noteOf = (found: SearchFound) => { const cut = cutOf(found); return cut ? t("copy.cut", cut) : undefined; };
  const writes = useWrites({ server, talkId, turns, onTurn: (turn) => setTurns((all) => all.map((one) => (one.id === turn.id ? turn : one))), onAnswer });
  /** What waits stands above something that came later. */
  const above = turns.flatMap(({ writes: all = [] }, at) => at < turns.length - 1 || open !== null ? all.filter(({ state }) => state === "waiting") : []);
  useEffect(() => { if (begun) last.current?.scrollIntoView?.({ block: "start" }); }, [begun, turns.length, open?.question]);

  async function ask(question: string, how: SearchWay) {
    if (!dataset || waiting) return;
    const mine = stop.current = new AbortController();
    setText("");
    setOpen({ question, way: how, stage: null, answer: "", problem: null });
    const said = await server.ask({ datasetId: dataset.id, question, way: how, talkId }, mine.signal, (now) => { if (!mine.signal.aborted) setOpen((one) => one && { ...one, ...now }); });
    if (mine.signal.aborted) return;
    onAnswer();
    if (!here.current) return;
    if (!said.ok) { setOpen({ question, way: how, stage: null, answer: "", problem: said.problem }); if (said.problem === "tooLong") setText((typed) => typed || question); return; }
    setOpen(null);
    setTurns((all) => [...all, said.value.turn]);
    const next = said.value.talkId;
    if (next !== null && talkId === null) { setTalkId(next); onMade(next); go(`/search/${encodeURIComponent(next)}`); }
  }
  function halt() {
    stop.current?.abort();
    setOpen((one) => one && { ...one, problem: "stopped" });
    field.current?.focus();
  }
  return (
    <section aria-label={t("talk")} className="flex min-w-0 flex-col gap-5">
      {(begun || saved) && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="min-w-0 flex-1 basis-48 break-words text-control">{t("about")} {dataset ? <Link href={`/datasets/${dataset.id}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 xl:min-h-0">{dataset.name}</Link> : <span className="font-semibold">{saved?.dataset?.name ?? t("goneDataset")}</span>}</p>
        {whole && <CopyButton variant="secondary" label={t("copy.whole")} note={saved?.hasEarlier ? t("copy.notEarlier") : undefined} get={() => turns.map(({ question, found }) => [`## ${question}`, cutOf(found) && t("foundOf", cutOf(found)!), copyOf(found), documentsOf(found).length > 0 && !found.sourcesOff && `${t("sources")}: ${documentsOf(found).join(", ")}`].filter(Boolean).join("\n\n")).join("\n\n")} />}
        <Link href="/search" onClick={onNew} className={linkButton(false)}>{t("new")}</Link>
      </div>}
      {saved?.hasEarlier && <p className="text-control text-muted"><Link href={`/sessions/${encodeURIComponent(saved.id)}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">{t("whole")}</Link></p>}
      {begun && <ol aria-label={t("course")} className="grid gap-8">
        {turns.map((turn, at) => <li key={turn.id} ref={!open && at === turns.length - 1 ? last : undefined} className="grid min-w-0 scroll-mt-20 gap-3"><Asked question={turn.question} /><Answered found={turn.found} datasetId={chosen} codeOf={dataset ? (file) => server.codeOf(dataset.id, file) : undefined} onPassages={turn.found.way === "answer" && turn.found.answer === null && dataset ? () => void ask(turn.question, "passages") : undefined}>{!!turn.writes?.length && <Writes turn={turn} Approval={Approval} {...writes} />}</Answered>{copyOf(turn.found) !== null && <CopyButton label={t(turn.found.way === "answer" ? "copy.answer" : "copy.found")} note={noteOf(turn.found)} get={() => copyOf(turn.found)} />}</li>)}
        {open && <li ref={last} className="grid min-w-0 scroll-mt-20 gap-3"><Asked question={open.question} />
          {waiting ? <Waiting keeps={keeps} way={open.way} stage={open.stage} answer={open.answer} onStop={halt} />
            : open.problem && <Notice tone={open.problem === "stopped" ? "info" : "danger"} action={<span className="flex flex-wrap gap-2">{open.problem === "noAnswer" && <Button onClick={() => void ask(open.question, "passages")}>{t("passagesInstead")}</Button>}{open.problem !== "tooLong" && open.problem !== "notAllowed" && open.problem !== "gone" && <Button onClick={() => void ask(open.question, open.way)}>{t("again")}</Button>}</span>}>{t(open.problem === "stopped" ? "stopped" : `problems.${open.problem}`)}{open.problem === "tooLong" && turns.length > 0 && <> {t("longTalk")}</>}</Notice>}
        </li>}
      </ol>}
      {above.length > 0 && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-control"><p>{t("writes.above", { count: above.length })}</p><Button onClick={() => writes.show(above[0].id)}>{t("writes.show")}</Button></div>}
      {begun && !dataset ? <Notice tone="warning">{t("goneNote")}</Notice> : (
        <AskForm field={field} begun={begun} below={turns.some(({ writes: all }) => all?.some((one) => waitsForYes(one) || one.state === "refused"))} text={text} onText={setText} way={way} onWay={setWay} code={dataset?.hasCode} busy={waiting} empty={dataset?.documentCount === 0 ? dataset : null} onAsk={() => void ask(text.trim(), way)}
          choice={!begun && <Select aria-label={t("dataset")} className="min-w-0 max-w-full" value={chosen ?? "-"} otherwise={t("choose")} onChange={setChosen} options={datasets.map((one) => ({ value: one.id, label: one.name }))} />} />
      )}
      <p role="status" className="sr-only">{!open && turns.length > (saved?.turns.length ?? 0) ? t("arrived") : ""}</p>
    </section>
  );
}

/** The own questions from before. In a narrow window they stand below, and only as long as nothing is open. */
function Earlier({ server, asked: { answer, retry }, here }: { server: SearchServer; asked: ReturnType<typeof useAnswer<Awaited<ReturnType<SearchServer["talks"]>>>>; here: string | null }) {
  const t = useTranslations("search"), ago = useAgo(), { Link } = useApp(), [older, setOlder] = useState<EarlierSearches | null>(null), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const first = answer?.ok ? answer.value : null, talks = [...(first?.talks ?? []), ...(older?.talks ?? [])].filter((one, at, all) => all.findIndex(({ id }) => id === one.id) === at);
  async function more() {
    setBusy(true); setFailed(false);
    const next = await server.talks(talks.at(-1)?.id ?? null);
    setBusy(false);
    if (next.ok) setOlder({ talks: [...(older?.talks ?? []), ...next.value.talks], hasMore: next.value.hasMore }); else setFailed(true);
  }
  return (
    <nav aria-label={t("earlier")} className={cn("grid min-w-0 content-start gap-3", STAYS, here && "max-lg:hidden")}>
      <h2 className="text-heading">{t("earlier")}</h2>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? answer.problem === "off" ? <p className="text-control text-muted">{t("keepsNone")}</p> : <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>
        : talks.length === 0 ? <p className="text-control text-muted">{t("noEarlier")}</p> : (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{talks.map((one) => <li key={one.id}><Link href={`/search/${encodeURIComponent(one.id)}`} aria-current={one.id === here ? "page" : undefined} className={cn("block min-h-11 px-4 py-2.5", one.id === here && "bg-selected text-on-selected")}><span className="line-clamp-2 break-words text-control font-medium">{one.title}</span><span className={cn("block text-caption", one.id !== here && "text-muted")}>{ago(one.lastAt)}{!!one.waits && <> <Badge tone="warning">{t("writes.waits")}</Badge></>}</span></Link></li>)}</ul>
            {failed && <Notice tone="danger">{t("problems.unknown")}</Notice>}
            {(older ?? first)?.hasMore && <Button className="justify-self-center" busy={busy} onClick={() => void more()}>{t("more")}</Button>}
          </>
        )}
    </nav>
  );
}
