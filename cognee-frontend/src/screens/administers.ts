import { createContext } from "react";

/** Whether the signed-in account administers the server. */
export const Administers = createContext(false);

/** Asks again which teams the person is in, for the choice at the top. */
export const AskTeamsAgain = createContext<() => void>(() => {});
