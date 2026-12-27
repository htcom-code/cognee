import { createContext } from "react";

/** Whether the signed-in account administers the server. */
export const Administers = createContext(false);

/** Asks again which teams the person is in, for the choice at the top. */
export const AskTeamsAgain = createContext<() => void>(() => {});

/** Takes a contact that was just saved over into the help menu. */
export const ShowContact = createContext<(address: string | null) => void>(() => {});
