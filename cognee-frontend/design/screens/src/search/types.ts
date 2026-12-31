import type { Write } from "../mcp/types";

/**
 * "answer": a model answers with what was found. "passages": what was found, and no model is asked.
 * "words": only what holds the very words, and what stands in quotes as it is written there. No model is asked.
 * "code": the code of the repositories in the dataset, by names, notes and paths. Offered only where there is one. No model is asked.
 */
export const SEARCH_WAYS = ["answer", "passages", "words", "code"] as const;
export type SearchWay = (typeof SEARCH_WAYS)[number];

/** A piece of what was found, the closest to the question first. */
export interface Passage {
  /** The document it stands in. Null for what comes from the graph, or where the server does not know it. */
  document: { id: string; name: string } | null;
  text: string;
}

export const CODE_PLACES = ["function", "class", "module", "route", "other"] as const;
/** Where something stands in the code of a repository. The code itself is not kept. */
export interface CodePlace { id: string; kind: (typeof CODE_PLACES)[number]; name: string; file: string; line: number | null; /** What is written about it in the code. */ about: string | null }
/** The best ones first, at most 50. `total` counts all. */
export interface CodeFound { places: CodePlace[]; total: number }
/** Something of the graph, as in `Thing`. */
export interface UsedThing { id: string; name: string; type: string }

export interface SearchFound {
  way: SearchWay;
  /** In Markdown. Null when nothing was found to answer from, and always without a model. Never the text of an error. */
  answer: string | null;
  /** For an answer, what it was given to answer from. Null when that was not kept, as in older conversations. */
  passages: Passage[] | null;
  /** The person has turned the sources off, so that an answer comes without a word about them. Never set for "passages". */
  sourcesOff?: true;
  /** More was found than the model can take, so that it got only the closest of it. */
  partly: boolean;
  /** For "words", and only for that: how many passages hold them. More than `passages` when the list was cut. */
  total?: number;
  /** For "code", and only for that. `passages` is empty then. */
  code?: CodeFound;
  /** For an answer, what of the graph it was given to answer from. Left out when that was not kept, and for all other ways. */
  things?: UsedThing[];
}

export interface SearchTurn {
  id: string;
  question: string;
  at: string;
  found: SearchFound;
  /** What cognee wants to write at other services for this answer, in the order it asked. Left out when there is nothing. */
  writes?: Write[];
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
  /** All that is known of one file, from its top to its end. Empty for a file it does not know. What is "other", such as an import, may be missing in the graph. */
  codeOf(datasetId: string, file: string): Promise<SearchResult<CodePlace[]>>;
  /**
   * Approves or rejects one write, and answers with the whole turn as it is then. It may take a minute.
   * The server carries out one write only once. When it was decided already, elsewhere or before, the answer is just how it stands.
   */
  decide(writeId: string, yes: boolean): Promise<SearchResult<SearchTurn>>;
}
