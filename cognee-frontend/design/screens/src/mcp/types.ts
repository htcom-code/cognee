import type { Found } from "../notify/types";

/** "browser": OAuth, on a page of the service. */
export type SignIn = "browser" | "key" | "none";
/** "team": one account for all of a team. "each": everybody connects their own. Without a sign-in it is always "team". */
export type Whose = "team" | "each";
export type Reach = "read" | "write";

/** `reads` is what the server says of the tool: true for read-only, false for one that changes something, null when it says nothing. `deletes`: its name says that it deletes, and the server does not say otherwise. It is never chosen by itself. */
export interface McpTool { name: string; about: string | null; reads: boolean | null; deletes: boolean; params: { name: string; required: boolean }[] }

/** How the rest of a long list comes. Without a way nobody knows whether a list is whole, and then nothing is taken for deleted. */
export type More = { how: "skip"; skipParam: string; sizeParam: string | null; size: number } | { how: "mark"; markParam: string; markAt: string } | { how: "none" };

/** Which tools give the documents, and where in their answers things stand. A place is a path such as "0.title", and "" while nobody chose it. */
export interface Bring {
  list: { tool: string; fixed: Record<string, string>; idAt: string; titleAt: string; /** Null: every document is read each time. */ changedAt: string | null; more: More };
  read: { tool: string; fixed: Record<string, string>; idParam: string; textAt: string };
  /** What people choose from, such as folders. Null: always everything. */
  pick: { tool: string; idAt: string; nameAt: string; /** Of the tool that lists. */ param: string } | null;
}

export interface McpWish {
  name: string;
  /** An address, or the picture itself as a data address while it is new. PNG, JPEG or WebP up to 1 MB. Null for the first letter of the name. */
  image: string | null;
  address: string;
  signIn: SignIn;
  whose: Whose;
  /** The team whose people see it and whose dataset it fills. Always null for "each", which everybody sees, and never null for "team" once it is checked or saved. */
  teamId: string | null;
  reach: Reach;
  /** cognee asks before it writes there. Only for what is written from the pages of cognee, not for AI tools that come in over MCP. */
  asks: boolean;
  /** Those cognee may use. */
  tools: string[];
  /** Tools of which the server says nothing, and an administrator says that they only read. */
  saidReads: string[];
  /** Null: nothing is kept, and the tools are only used while cognee answers. */
  bring: Bring | null;
}

export type McpTrouble = "toolsGone" | "noAnswer" | "ended";
/** One an administrator has registered. "draft" was begun and never saved, and only administrators see it. */
export interface McpSource extends McpWish {
  id: string;
  state: "draft" | "on" | "off";
  trouble: McpTrouble | null;
  /** How many are connected now. */
  accounts: number;
  /** For "key" with one account for the team. The key itself never comes back. */
  keySet: boolean;
  changed: { byEmail: string; at: string };
  /** Changes of one in use that were checked and not saved, as when somebody left for the sign-in. The source works as before until they are. Null when there are none. */
  pending: McpWish | null;
}

/** `known`: the server knows this kind of service and has filled `suggest` completely. Otherwise it is a guess from the names of the tools. */
export interface Checked { tools: McpTool[]; known: string | null; suggest: Bring | null; /** Whose sign-in it was. Null without one, and where the service does not say. */ account: string | null }

/** `count` things came, and `found` is the first of them with all of its places. */
export interface Called { count: number; found: Found[] }
export interface Tried { title: string; changedAt: string | null; /** Of the text. */ start: string }

/**
 * `refused`: the sign-in was refused or not finished. `wrongKey`: the service does not take the key. `noTools`: it answers, and offers this account nothing.
 * `toolFails`: the tool did not run with these values. `cannotKeep`: the server has no way to store a secret safely.
 */
export const MCP_PROBLEMS = ["noAnswer", "notMcp", "refused", "wrongKey", "noTools", "toolFails", "cannotKeep", "notAllowed", "gone", "offline", "unknown"] as const;
export type McpProblem = (typeof MCP_PROBLEMS)[number];
export type McpAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: McpProblem };

/** For administrators of the server. */
export interface McpAdminServer {
  /** `teams` are all teams of the server. */
  list(): Promise<McpAnswer<{ sources: McpSource[]; teams: { id: string; name: string }[] }>>;
  /** What was offered the last time somebody looked, for `pending` where there is one. Null when nobody has got that far. */
  tools(id: string): Promise<McpAnswer<Checked | null>>;
  /**
   * Keeps what is written, with the key, and then looks what stands at the address: a new one as "draft", one in use as `pending`. `id` is null for a new one.
   * "browser" leaves for the service and comes back to `/settings/sources/<id>`, so that it answers only when it cannot leave. An empty `key` keeps the one that is set, and only while the address is the same.
   * Without a picture the server looks for one of the service, unless `imageRemoved` says that somebody took it away here. `image` is the one there is now, null when none was found. One that was found for another address goes.
   * With a problem as the answer nothing of this is kept: no new "draft", and `pending` stays as it was.
   */
  check(id: string | null, wish: McpWish, key: string, imageRemoved: boolean): Promise<McpAnswer<{ id: string; checked: Checked; image: string | null }>>;
  /** Runs one tool with the sign-in of the check. Never one the server marks as writing. */
  call(id: string, tool: string, values: Record<string, string>): Promise<McpAnswer<Called>>;
  /** Brings the first few documents and keeps none. */
  tryOut(id: string, bring: Bring): Promise<McpAnswer<Tried[]>>;
  /** Puts it to use. For a team the sign-in of the check becomes the account of the team. Accounts end when the address, the sign-in or whose account it is has changed. */
  save(id: string, wish: McpWish): Promise<McpAnswer<null>>;
  /** Forgets `pending`. */
  drop(id: string): Promise<McpAnswer<null>>;
  turn(id: string, on: boolean): Promise<McpAnswer<null>>;
  /** Accounts that are connected end. What they brought stays. */
  remove(id: string): Promise<McpAnswer<null>>;
}

/** An account at one of them: the one of the team, or the own one. */
export interface McpAccount {
  account: string | null;
  byEmail: string;
  at: string;
  reach: Reach;
  lastAt: string | null;
  items: number | null;
  dataset: { id: string; name: string } | null;
  ended: boolean;
  /** Under this id it is in `SourcesServer.list` too, with `provider.id` as the id of the card. There one chooses what comes and how often. Null when nothing is brought, and for who may not change it. */
  sourceId: string | null;
}
/** What everybody sees of one that is on. Of a team only its people and administrators of the server see it. */
export interface McpCard { id: string; name: string; image: string | null; signIn: SignIn; whose: Whose; team: { id: string; name: string } | null; reach: Reach; brings: boolean; mine: McpAccount | null; /** Null for who does not run the server. */ accounts: number | null }

export interface McpServer {
  /** `mayWrite` as in `Sources`. Without it `reach` is "read" on every card. */
  cards(): Promise<McpAnswer<{ cards: McpCard[]; administers: boolean; mayWrite: boolean }>>;
  /** `reach` is never more than the administrator allows. "browser" leaves, and comes back to `/sources`. The account of a team is connected by an administrator. */
  connect(id: string, reach: Reach, key: string): Promise<McpAnswer<null>>;
  change(id: string, reach: Reach): Promise<McpAnswer<null>>;
  /** What was brought stays. Whoever may only read in the team can end an account of their own, but not that of a team. */
  end(id: string): Promise<McpAnswer<null>>;
}

/** Something cognee wants to write at a service. */
export interface WriteAsk {
  id: string;
  askedAt: string;
  source: { id: string; name: string; image: string | null };
  /** As whom it is written. */
  account: string | null;
  whose: Whose;
  /** "other": a tool cognee knows nothing about. Then its values are shown as they are. */
  what: "new" | "change" | "other";
  tool: string;
  title: string | null;
  /** The title there now, only when a change gives another one. `title` is the new one. Null when it is the same already. */
  titleBefore: string | null;
  /** Whether others can read it afterwards. Null when cognee does not know the service, and when a change leaves it as it is. */
  visibility: "published" | "draft" | null;
  /** Where in the service, such as the name of a folder. */
  place: string | null;
  /** In Markdown. Null for a change that leaves the text as it is, such as one of the title alone. Then `before` is null too. */
  text: string | null;
  /** The text as it is there now, for a change of the text. Null beside a `text` when it could not be read, and then nobody can tell either whether it changes meanwhile. */
  before: string | null;
  /** What is sent and does not stand in the fields above. `minor`: it is folded, because cognee knows this service and that the value changes nothing one has to decide about. Neither the service nor the model can say so. */
  values: { name: string; value: string; minor: boolean }[];
}

/**
 * "waiting" stays until somebody decides. "writing": approved, and the service has not answered yet.
 * "refused": the service said no, or cognee stopped before it sent anything. Nothing changed there. It can be approved again, or rejected.
 * "unknown": it was sent and no answer came. It is never sent again by itself.
 */
export type WriteState = "waiting" | "writing" | "done" | "rejected" | "refused" | "unknown";
export interface Write extends WriteAsk {
  state: WriteState;
  /** False while the person may only read in the team. They can reject it, and approve it once they may write again. */
  mayApprove: boolean;
  /** It was approved, but what stands there had changed. Nothing was written, and it waits again with what stands there now: `before`, `text` and `titleBefore` are new, of a change of the title alone only the last. */
  moved: boolean;
  /** The thing at the service when it is done. When that is unknown it is where to look, which nobody knows of a new one. */
  href: string | null;
  /** Why the service said no, in its own words and language. Only with "refused", and null when it gave no reason or cognee stopped by itself. */
  reason: string | null;
}
