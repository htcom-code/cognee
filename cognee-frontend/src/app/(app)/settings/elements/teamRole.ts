import type en from "@/i18n/messages/en.json";

/** What someone is in a team, by its key in the messages. */
export type TeamRole = keyof typeof en["settings"]["roles"];
