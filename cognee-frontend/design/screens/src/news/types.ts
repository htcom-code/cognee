import type { Language } from "../shell/types";

/** What came with one version of the server. Written by hand for the people who use it, in every language. */
export interface Release { version: string; /** A day. */ on: string; added: Record<Language, string>[]; fixed: Record<Language, string>[] }
export type NewsAnswer = { ok: true; value: { /** The whole number of the one that runs. One that was built without a tag ends in "-local", and is none of the releases. */ running: string; /** The newest first, and none that is newer than the one that runs. All that are written down when it was built without a tag. */ releases: Release[] } } | { ok: false; problem: "offline" | "unknown" };

export interface NewsServer { releases(): Promise<NewsAnswer> }
