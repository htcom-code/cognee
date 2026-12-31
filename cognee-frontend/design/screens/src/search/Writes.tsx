import { Loading } from "@cognee-ui/core";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import type { WriteProps } from "../mcp/WriteApproval";
import type { SearchProblem, SearchServer, SearchTurn } from "./types";

type Decision = "yes" | "no";
interface Deciding { deciding: Record<string, Decision>; problems: Record<string, SearchProblem>; decide: (id: string, yes: boolean) => void; place: (id: string) => (element: HTMLDivElement | null) => void }

/** Decides what waits, and looks again while the server still writes something that was approved before. */
export function useWrites({ server, talkId, turns, onTurn, onAnswer }: { server: SearchServer; talkId: string | null; turns: SearchTurn[]; onTurn: (turn: SearchTurn) => void; onAnswer: () => void }): Deciding & { show: (id: string) => void } {
  const [deciding, setDeciding] = useState<Record<string, Decision>>({}), [problems, setProblems] = useState<Record<string, SearchProblem>>({}), [decided, setDecided] = useState<string | null>(null);
  const places = useRef<Record<string, HTMLDivElement | null>>({}), here = useRef(true), latest = useRef(onTurn);
  latest.current = onTurn;
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const without = <Value,>(all: Record<string, Value>, id: string) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)) as Record<string, Value>;
  async function decide(id: string, yes: boolean) {
    setDeciding((all) => ({ ...all, [id]: yes ? "yes" : "no" })); setProblems((all) => without(all, id)); setDecided(null);
    const said = await server.decide(id, yes);
    if (said.ok) onAnswer();
    // The person may only read in the team now, and the card has to know.
    const again = !said.ok && said.problem === "notAllowed" && talkId ? await server.open(talkId) : null;
    if (!here.current) return;
    if (again?.ok) for (const turn of again.value.turns) if (turn.writes) latest.current(turn);
    setDeciding((all) => without(all, id));
    if (said.ok) latest.current(said.value); else setProblems((all) => ({ ...all, [id]: said.problem }));
    setDecided(id);
  }
  // The buttons went with the decision. The focus stays at what came of it, and is not taken from somebody who writes meanwhile.
  useEffect(() => { if (decided && (document.activeElement === document.body || !document.activeElement)) places.current[decided]?.focus({ preventScroll: true }); }, [decided]);
  const writing = turns.some(({ writes = [] }) => writes.some(({ id, state }) => state === "writing" && !deciding[id]));
  useEffect(() => {
    if (!writing || !talkId) return;
    const timer = setInterval(() => void server.open(talkId).then((said) => { if (said.ok && here.current) for (const turn of said.value.turns) if (turn.writes) latest.current(turn); }), 5000);
    return () => clearInterval(timer);
  }, [writing, talkId, server]);
  return {
    deciding, problems, decide: (id, yes) => void decide(id, yes), place: (id) => (element) => { places.current[id] = element; },
    show(id) { places.current[id]?.scrollIntoView?.({ block: "start" }); places.current[id]?.focus({ preventScroll: true }); },
  };
}

/** What cognee wants to write for one answer. What came of it stands on each of them, and a model says nothing about it: it may tell it wrong. */
export function Writes({ turn: { writes = [] }, Approval, deciding, problems, decide, place }: Deciding & { turn: SearchTurn; Approval: ComponentType<WriteProps> }) {
  const t = useTranslations("search"), waits = writes.some(({ id, state }) => state === "waiting" && deciding[id] !== "yes"), open = waits || writes.some(({ state }) => state === "waiting" || state === "writing" || state === "refused"), writing = writes.some(({ id, state }) => state === "writing" || deciding[id] === "yes");
  const why = (problem: SearchProblem | undefined, mayApprove: boolean) => !problem || (problem === "notAllowed" && !mayApprove) ? null : problem === "notAllowed" || problem === "gone" ? t(`writes.${problem}`) : t("writes.notSaid");
  return (
    <>
      {writes.length > 1 && open && <p className="text-control text-muted">{t("writes.several", { count: writes.length })}</p>}
      {writes.map((write) => <div key={write.id} ref={place(write.id)} tabIndex={-1} className="min-w-0 scroll-mt-20 rounded-card"><Approval write={write} deciding={deciding[write.id] ?? null} problem={why(problems[write.id], write.mayApprove)} onDecide={(yes) => decide(write.id, yes)} /></div>)}
      {writing && <Loading>{t("writes.writing")}</Loading>}
      {waits && <p className="text-caption text-muted">{t("writes.note")}</p>}
    </>
  );
}
