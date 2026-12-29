import type { Write } from "../mcp/types";

/** "answer": a model answers with what was found. "passages": what was found, and no model is asked. */
export const SEARCH_WAYS = ["answer", "passages"] as const;
export type SearchWay = (typeof SEARCH_WAYS)[number];

/** A piece of what was found, the closest to the question first. */
export interface Passage {
  /** The document it stands in. Null for what comes from the graph, or where the server does not know it. */
  document: { id: string; name: string } | null;
  text: string;
}

export interface SearchFound {
  way: SearchWay;
  /** In Markdown. Null when nothing was found to answer from, and always for "passages". Never the text of an error. */
  answer: string | null;
  /** For an answer, what it was given to answer from. Null when that was not kept, as in older conversations. */
  passages: Passage[] | null;
  /** The person has turned the sources off, so that an answer comes without a word about them. Never set for "passages". */
  sourcesOff?: true;
  /** More was found than the model can take, so that it got only the closest of it. */
  partly: boolean;
}

export interface SearchTurn {
  id: string;
  question: string;
  at: string;
  found: SearchFound;
  /** What cognee wants to write at other services for this answer, in the order it asked. Left out when there is nothing. */
  writes?: Write[];
  /** What cognee says when all of them are decided. Null while one still waits, and when it says nothing more. */
  after?: string | null;
}

export interface SearchTalk {
  id: string;
  /** Null when it was deleted, or is not open to the person any more. Then nothing more can be asked here. */
  dataset: { id: string; name: string } | null;
  /** The last ones, oldest first. */
  turns: SearchTurn[];
  hasEarlier: boolean;
}

export interface EarlierSearch { id: string; /** The first question. */ title: string; lastAt: string; /** How many writes wait for a yes in it. Left out for none. */ waits?: number }
export interface EarlierSearches { talks: EarlierSearch[]; hasMore: boolean }

/** "tooLong": the question does not fit into the model. "noAnswer": the model failed or gave nothing usable. "off": the server keeps no conversations. */
export type SearchProblem = "notAllowed" | "gone" | "tooLong" | "noAnswer" | "off" | "offline" | "unknown";
export type SearchResult<Value> = { ok: true; value: Value } | { ok: false; problem: SearchProblem };

export interface SearchQuestion {
  datasetId: string;
  question: string;
  way: SearchWay;
  /** The one it goes on with. Null begins a new one. */
  talkId: string | null;
}

export interface SearchServer {
  /**
   * May take a minute. `signal` ends it when the person stops it; what it answers then is not looked at.
   * `told` may be called meanwhile, or not at all: with what goes on, and with all of the answer that is there so far.
   * `talkId` is null when the server keeps no conversations. Then every question stands alone.
   */
  ask(question: SearchQuestion, signal: AbortSignal, told: (now: { stage: "finding" | "answering"; answer: string }) => void): Promise<SearchResult<{ talkId: string | null; turn: SearchTurn }>>;
  /** The own ones that were begun on this screen, the last one first. The ids are those of the conversations in `ConversationServer`. */
  talks(after: string | null): Promise<SearchResult<EarlierSearches>>;
  open(talkId: string): Promise<SearchResult<SearchTalk>>;
  /**
   * Approves or rejects one write, and answers with the whole turn as it is then. It may take a minute.
   * The server carries out one write only once. When it was decided already, elsewhere or before, the answer is just how it stands.
   */
  decide(writeId: string, yes: boolean): Promise<SearchResult<SearchTurn>>;
}
