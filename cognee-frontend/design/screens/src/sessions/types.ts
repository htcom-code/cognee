import type { SearchFound } from "../search/types";

/** What a person and their AI tools asked, saved and did with cognee, kept as conversations. Nobody else gets to see them, also not the owner of the dataset or an administrator: for them such an id is "gone". */
export interface Conversation {
  id: string;
  /** The first question, cut short. Null when nothing was asked in it. */
  title: string | null;
  /** The program it was held in, by its own name. Null for one the server does not know. */
  tool: string | null;
  dataset: { id: string; name: string } | null;
  lastAt: string;
  /** "done" is also for one that just stopped: agents seldom say that they are through. */
  state: "running" | "done" | "failed";
  /** How many writes wait for a yes in it, which is given on the page of the search under the same id. Left out for none. */
  waits?: number;
  /** How many uses of a tool failed in it. */
  failed: number;
  /** How many answers were rated 1 or 2 of 5. Kept when what was said is dropped. */
  low: number;
}

/** A question with its answer, or something that was told to be remembered. */
export interface Turn { kind: "asked" | "saved"; id: string; at: string; question: string; answer: string; /** From 1, bad, to 5, good. */ score: number | null; feedback: string | null; /** For a question of the search, what was found, as it was shown there. Null or left out for all others. */ found?: SearchFound | null }
/** Something the agent did in between. */
export interface Step { kind: "step"; id: string; at: string; tool: string; ok: boolean; /** What it looked for. */ query: string; error: string }
export type Entry = Turn | Step;

export interface ConversationDetails extends Conversation {
  /** The id as AI tools know it, to go on with it there. */
  sessionId: string;
  startedAt: string;
  /** The last ones, oldest first. */
  entries: Entry[];
  hasEarlier: boolean;
  model: string | null;
  tokens: number;
  /** In US dollars. Null as soon as one of the models used has no price. */
  cost: number | null;
  /** What was learned here goes into the graph of the dataset. Null when that has not been done yet. The server keeps no note of one that is under way, so cognee never says "running". */
  learned: { state: "running" | "done" | "failed"; at: string } | null;
  mayDelete: boolean;
}

export const PERIODS = ["24h", "7d", "30d", "all"] as const;
export type Period = (typeof PERIODS)[number];
export type ConversationSign = "failed" | "low";
export interface ConversationWish { period: Period; /** Null for all. */ tool: string | null; find: string; /** Only those where a tool failed, or an answer was rated low. Null for all. */ sign: ConversationSign | null; /** The last one that is there already. */ after: string | null }
export interface ConversationPage { conversations: Conversation[]; hasMore: boolean; /** All in the period, whichever tool is chosen. */ tools: string[]; /** All in the period, whatever else was wished for. */ counts: { all: number; failed: number; low: number } }

/** What one model was used for in a period. */
export interface ModelUse {
  model: string;
  conversations: number;
  /** In tokens. */
  read: number;
  wrote: number;
  /** In US dollars. Null where the server has no price, and never 0 for that. With a price of its own it is counted with that. */
  cost: number | null;
  /** Set by hand for this model, in US dollars for a million tokens. Null when it was not. */
  price: ModelPrice | null;
}
export interface ModelPrice { read: number; wrote: number }
/** `maySetPrice`: for who runs the server. A price counts for everybody on it. The most used first. */
export interface Usage { models: ModelUse[]; maySetPrice: boolean }

export type ConversationProblem = "notAllowed" | "gone" | "off" | /** Only for `setPrice`: the server has a price for this model by now, which counts. */ "priceKnown" | "offline" | "unknown";
export type ConversationAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: ConversationProblem };

export interface ConversationServer {
  list(wish: ConversationWish): Promise<ConversationAnswer<ConversationPage>>;
  read(id: string): Promise<ConversationAnswer<ConversationDetails>>;
  /** The entries that came before this one, oldest first. */
  earlier(id: string, before: string): Promise<ConversationAnswer<{ entries: Entry[]; hasEarlier: boolean }>>;
  remove(id: string): Promise<ConversationAnswer<null>>;
  usage(period: Period): Promise<ConversationAnswer<Usage>>;
  /** Only for a model without a price of the server. Null takes it away. Answers with the usage of the period as it is then. */
  setPrice(model: string, price: ModelPrice | null, period: Period): Promise<ConversationAnswer<Usage>>;
}
