import { createContext, useContext, useCallback, useEffect, useRef, useState } from "react";
import type { AppContext } from "./types";

const Context = createContext<AppContext | null>(null);
export const AppProvider = Context.Provider;

export function useApp(): AppContext {
  const app = useContext(Context);
  if (!app) throw new Error("A screen needs an AppProvider around it.");
  return app;
}

type Answer = { ok: true } | { ok: false };

/** Asks when `key` changes and again on `retry`. An answer to an older question is dropped. Null while it waits. */
export function useAnswer<Result extends Answer>(ask: () => Promise<Result>, key: string) {
  const [state, setState] = useState<{ key: string; answer: Result } | null>(null);
  const [turn, setTurn] = useState(0);
  const latest = useRef(ask);
  latest.current = ask;
  const question = useRef(0);
  const quietly = useRef(false);
  useEffect(() => {
    const mine = ++question.current, quiet = quietly.current;
    quietly.current = false;
    void latest.current().then((answer) => {
      if (question.current === mine) setState((before) => (quiet && !answer.ok && before?.key === key ? before : { key, answer }));
    });
    return () => { question.current++; };
  }, [key, turn]);
  const retry = useCallback(() => { setState(null); setTurn((value) => value + 1); }, []);
  /** Asks again and keeps what is there until the answer comes. */
  const refresh = useCallback(() => setTurn((value) => value + 1), []);
  /** Like refresh, for asking without being asked to: a failure leaves the page as it is. */
  const look = useCallback(() => { quietly.current = true; setTurn((value) => value + 1); }, []);
  /** Shows what a change has answered, in place of asking again. */
  const show = useCallback((answer: Result) => { question.current++; setState({ key, answer }); }, [key]);
  return { answer: state?.key === key ? state.answer : null, retry, refresh, look, show };
}
