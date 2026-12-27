import type { HelpLink } from "../shell/types";

/** Where people of this server ask for help: an address for mail, or a page. Everybody reads it, its administrators set it. */
export type ContactProblem = "notAllowed" | "invalid" | "offline" | "unknown";
export type ContactAnswer = { ok: true; value: { address: string | null } } | { ok: false; problem: ContactProblem };
export interface ContactServer {
  load(): Promise<ContactAnswer>;
  /** Null leaves no way to ask. */
  save(address: string | null): Promise<ContactAnswer>;
}

/** The line in the help menu, for the app to put between the others. None when nothing is set, or when it is neither of the two. */
export function contactLink(address: string | null | undefined): HelpLink[] {
  const at = address?.trim() ?? "";
  if (/^https:\/\//i.test(at)) return [{ kind: "contact", href: at }];
  return /^[^\s@:/?]+@[^\s@:/?]+$/.test(at) ? [{ kind: "contact", href: `mailto:${at}` }] : [];
}
