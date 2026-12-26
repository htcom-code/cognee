/** What agents and people asked, saved and did with cognee, kept as conversations. */
export interface Conversation {
  id: string;
  /** The first question, cut short. Null when nothing was asked in it. */
  title: string | null;
  /** The program it was held in, by its own name. Null for one the server does not know. */
  tool: string | null;
  dataset: { id: string; name: string } | null;
  /** Of somebody else it is seen through a shared dataset, or as the work of an agent of this person. */
  owner: { email: string; isYou: boolean };
  lastAt: string;
  /** "done" is also for one that just stopped: agents seldom say that they are through. */
  state: "running" | "done" | "failed";
}

/** A question with its answer, or something that was told to be remembered. */
export interface Turn { kind: "asked" | "saved"; id: string; at: string; question: string; answer: string; /** From 1, bad, to 5, good. */ score: number | null; feedback: string | null }
/** Something the agent did in between. */
export interface Step { kind: "step"; id: string; at: string; tool: string; ok: boolean; /** What it looked for. */ query: string; error: string }
export type Entry = Turn | Step;

export interface ConversationDetails extends Conversation {
  startedAt: string;
  /** The last ones, oldest first. */
  entries: Entry[];
  hasEarlier: boolean;
  model: string | null;
  tokens: number;
  /** In US dollars. Null where the server has no price for the model. */
  cost: number | null;
  /** What was learned here goes into the graph of the dataset. Null when that has not been done yet. */
  learned: { state: "running" | "done" | "failed"; at: string } | null;
  mayDelete: boolean;
}

export const PERIODS = ["24h", "7d", "30d", "all"] as const;
export type Period = (typeof PERIODS)[number];
export interface ConversationWish { period: Period; /** Null for all. */ tool: string | null; find: string; /** The last one that is there already. */ after: string | null }
export interface ConversationPage { conversations: Conversation[]; hasMore: boolean; /** All in the period, whichever tool is chosen. */ tools: string[] }

export type ConversationProblem = "notAllowed" | "gone" | "off" | "offline" | "unknown";
export type ConversationAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: ConversationProblem };

export interface ConversationServer {
  /** @pending The server finds none by its words, and does not give the title in a list. */
  list(wish: ConversationWish): Promise<ConversationAnswer<ConversationPage>>;
  read(id: string): Promise<ConversationAnswer<ConversationDetails>>;
  /** @pending The server gives the last twenty alone. */
  earlier(id: string, before: string): Promise<ConversationAnswer<{ entries: Entry[]; hasEarlier: boolean }>>;
  remove(id: string): Promise<ConversationAnswer<null>>;
}
