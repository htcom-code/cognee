import { Button, Notice, Textarea } from "@cognee-ui/core";
import { ArrowLeft, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslations } from "use-intl";
import { Answered, Asked, isPage, Waiting } from "../search/parts";
import type { SearchProblem, SearchServer, SearchTurn } from "../search/types";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { leadTo } from "./lead";
import type { GraphView } from "./types";
import { UsedThings } from "./Used";

type State = { waits: true; stage: "finding" | "answering" | null; answer: string } | { problem: SearchProblem } | { turn: SearchTurn; talkId: string | null };
export interface AskedHere { question: string; state: State }

/** Asks the same as the search page, one question at a time. `onOwn` is told the id of each answer before it shows. */
export function useAsk(server: SearchServer, datasetId: string | null, onOwn: (turnId: string) => void) {
  const [text, setText] = useState(""), [asked, setAsked] = useState<AskedHere | null>(null), running = useRef<AbortController | null>(null), here = useRef(true);
  // Somebody who goes elsewhere gets the answer all the same: it is kept with the earlier questions.
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const waits = asked !== null && "waits" in asked.state;
  async function ask(given: string) {
    const question = given.trim(), mine = new AbortController(), set = (state: State) => { if (here.current && !mine.signal.aborted) setAsked({ question, state }); };
    if (!question || !datasetId || waits) return;
    running.current = mine;
    setText("");
    set({ waits: true, stage: null, answer: "" });
    const said = await server.ask({ datasetId, question, way: "answer", talkId: null }, mine.signal, (now) => set({ waits: true, ...now }));
    if (said.ok) onOwn(said.value.turn.id);
    set(said.ok ? said.value : { problem: said.problem });
    if (!said.ok && said.problem === "tooLong" && !mine.signal.aborted) setText((typed) => typed || question);
  }
  const close = () => { running.current?.abort(); setAsked(null); };
  /** The question comes back into the field, to be put in other words. */
  const stop = () => { const question = asked?.question ?? ""; close(); setText((typed) => typed || question); };
  const turn = asked && "turn" in asked.state ? asked.state.turn : null, used = turn?.found.answer?.trim() && !isPage(turn.found.answer) ? turn.found.things?.map(({ id }) => id) ?? null : null;
  return { text, setText, asked, waits, ask, close, stop, used: used?.length ? used : null };
}
type Asking = ReturnType<typeof useAsk>;

export function AskField({ asking: { text, setText, ask, waits }, field, onAsk }: { asking: Asking; field: RefObject<HTMLTextAreaElement | null>; /** Before the question goes out. */ onAsk: () => void }) {
  const t = useTranslations("graph.ask"), s = useTranslations("search"), ready = text.trim() !== "" && !waits, send = () => { if (!ready) return; onAsk(); void ask(text); };
  return (
    <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); send(); }}>
      <Textarea ref={field} aria-label={t("field")} placeholder={t("field")} rows={1} value={text} className="field-sizing-content max-h-40 min-h-11 flex-1" onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return; event.preventDefault(); send(); }} />
      <Button type="submit" variant="primary" size="icon" aria-label={s("ask")} disabled={!ready} className="size-11"><SendHorizontal aria-hidden className="size-4" /></Button>
    </form>
  );
}

/** The whole answer, in place of the list. */
export function AnswerPanel({ asking: { asked, ask, stop, used }, view, datasetId, onClose, onOpen }: { asking: Asking; view: GraphView; datasetId: string; onClose: () => void; onOpen: (id: string) => void }) {
  const t = useTranslations("graph.ask"), s = useTranslations("search"), { Link } = useApp(), title = useRef<HTMLHeadingElement>(null);
  useEffect(() => leadTo(title.current), []);
  if (!asked) return null;
  const { question, state } = asked, turn = "turn" in state ? state.turn : null, problem = "problem" in state ? state.problem : turn?.found.answer && isPage(turn.found.answer) ? "noAnswer" : null, talkId = "talkId" in state ? state.talkId : null;
  const asks = !!turn?.writes?.some(({ state: now }) => now === "waiting");
  return (
    <section aria-label={t("answer")} className="grid min-w-0 content-start gap-4">
      <Button variant="ghost" className="-ml-3 justify-self-start" onClick={onClose}><ArrowLeft aria-hidden className="size-4" />{t("toList")}</Button>
      <h2 ref={title} tabIndex={-1} className="sr-only">{t("answer")}</h2>
      <Asked question={question} />
      <div aria-live="polite" className="grid min-w-0 gap-4">
        {"waits" in state && <Waiting keeps={false} way="answer" stage={state.stage} answer={state.answer} onStop={stop} />}
        {problem && <Notice tone="danger" action={problem !== "notAllowed" && problem !== "gone" && problem !== "tooLong" && <Button onClick={() => void ask(question)}>{s("again")}</Button>}>{problem === "noAnswer" ? t("noAnswer") : s(`problems.${problem}`)}</Notice>}
        {turn && !problem && !turn.found.answer?.trim() && <div className="grid gap-1 rounded-card border border-line bg-surface px-4 py-3"><p className="text-body">{s("nothing")}</p><p className="text-control text-muted">{t("nothingNote")}</p></div>}
        {turn && !problem && !!turn.found.answer?.trim() && <Answered found={turn.found} datasetId={datasetId}>{used && <UsedThings ids={used} view={view} onOpen={onOpen} />}</Answered>}
        {asks && <p className="text-control">{t("wantsToWrite")}</p>}
      </div>
      {talkId && <Link href={`/search/${encodeURIComponent(talkId)}`} className={`${linkButton(asks)} justify-self-start`}>{t("goOn")}</Link>}
    </section>
  );
}
