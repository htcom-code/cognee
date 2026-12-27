import type { NamedTeam } from "../shell/team-names";
import type { Language } from "../shell/types";
import type { ToolLimit } from "../team-settings/types";

/** The AI tools and programs that work as somebody: signed in through the browser, or with an API key. */

export type Method = "browser" | "key";
export type Access = "read" | "write";
export type ConnectionProblem = "notAllowed" | "decided" | "gone" | "tooWide" | "tooManyKeys" | "methodOff" | "offline" | "unknown";
export type ConnectionAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: ConnectionProblem };

/** `tools`: whether the team lets AI tools in, and what those of this person may do there at most. */
export interface ToolTeam extends NamedTeam { mayWrite: boolean; tools?: { enabled: boolean; may: ToolLimit } }

export interface Connection {
  id: string;
  /** Given by the person, and the name of the tool until then. Null for a key from before keys had names. */
  name: string | null;
  /** What signed in, as it named itself. Null for a key, which can be used anywhere. */
  tool: string | null;
  method: Method;
  /** Null for one that follows the person, while they are in no team. Its owner only in the list of everybody, for administrators. */
  team: NamedTeam | null;
  /** An older key without a team of its own: it is used in the team the person works in. */
  followsTeam: boolean;
  access: Access;
  /** The first characters of a key, to tell it from others. Null for a browser connection. */
  keyStart: string | null;
  state: "active" | "expired";
  issuedAt: string;
  /** Null when it does not expire. */
  expiresAt: string | null;
  lastUsedAt: string | null;
  ownerEmail: string;
}

export interface ConnectionTerms { access: Access; /** Null for no expiry. */ days: number | null }

export interface ConnectionRequest extends ConnectionTerms {
  id: string;
  name: string;
  method: Method;
  purpose: string;
  team: NamedTeam;
  byEmail: string;
  askedAt: string;
  state: "waiting" | "rejected" | "approved";
  /** From the one who decided. */
  reason: string | null;
  /** What was approved, which may be less than what was asked for. */
  given: ConnectionTerms | null;
}

export type Methods = Record<Method, { on: boolean; needsApproval: boolean }>;

export interface Connections {
  connections: Connection[];
  /** Those that wait or were decided and not seen yet. An approved key goes away once it was collected. */
  requests: ConnectionRequest[];
  methods: Methods;
  teams: ToolTeam[];
  /** What a tool is given to connect to. Null while whoever runs the server has not set it. */
  address: string | null;
  /** The person administers the server: sees and ends what others have connected. */
  administers: boolean;
}

export interface Call { at: string; tool: string; dataset: string | null; ok: boolean }

export interface ToolInfo {
  name: string;
  does: string;
  /** "manage" is for administrators of the team or the server. */
  needs: Access | "manage";
  inputs: { name: string; required: boolean; about: string }[];
}

export interface AskedKey extends ConnectionTerms { name: string; purpose: string; teamId: string }

export interface ConnectionsServer {
  list(): Promise<ConnectionAnswer<Connections>>;
  rename(id: string, name: string): Promise<ConnectionAnswer<Connections>>;
  /** Counted from now. Refuses with "tooWide" a later end where the method needs approval, except to an administrator of the server. */
  setExpiry(id: string, days: number | null): Promise<ConnectionAnswer<Connections>>;
  /** Its tokens stop at once. */
  end(id: string): Promise<ConnectionAnswer<Connections>>;
  calls(id: string): Promise<ConnectionAnswer<Call[]>>;
  /** Gives the key right away, or null when somebody has to approve it first. */
  askKey(asked: AskedKey): Promise<ConnectionAnswer<{ key: string | null; connections: Connections }>>;
  /** The key of an approved request. The server shows it this once, and only to the one who asked. */
  collect(requestId: string): Promise<ConnectionAnswer<{ key: string; connections: Connections }>>;
  /** Takes back what waits, or puts away what was decided. */
  withdraw(requestId: string): Promise<ConnectionAnswer<Connections>>;
  tools(language: Language): Promise<ConnectionAnswer<ToolInfo[]>>;
  /** From here on for administrators of the server. */
  everybody(): Promise<ConnectionAnswer<{ connections: Connection[]; requests: ConnectionRequest[] }>>;
  endOf(id: string): Promise<ConnectionAnswer<null>>;
  /** Refuses with "tooWide" what goes beyond the request. */
  approve(requestId: string, given: ConnectionTerms, reason: string | null): Promise<ConnectionAnswer<null>>;
  reject(requestId: string, reason: string | null): Promise<ConnectionAnswer<null>>;
  setMethod(method: Method, set: { on: boolean; needsApproval: boolean }): Promise<ConnectionAnswer<Connections>>;
}

/** What the page shows on which somebody lets a tool in. */
export interface Consent {
  tool: string;
  /** The host the browser goes to afterwards. Null for a program on the computer of the person. */
  returnsTo: string | null;
  /** The most it asks for. */
  access: Access;
  days: number;
  teams: ToolTeam[];
  needsApproval: boolean;
}

export interface ConsentServer {
  load(): Promise<ConnectionAnswer<Consent>>;
  /** Then the browser goes back to the tool, or the request waits. */
  allow(given: { teamId: string; access: Access; days: number; purpose: string | null }): Promise<ConnectionAnswer<"connected" | "waiting">>;
  refuse(): Promise<ConnectionAnswer<null>>;
}
