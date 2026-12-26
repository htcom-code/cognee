/** What the server tells people, and the ways it does. For administrators of the server, and for the owner and admins of a team about their team. */

/** Those before "accountApproved" go to the people who decide, the others to the person it is about. */
export type NotifyEvent = "signUp" | "joinRequest" | "levelRequest" | "datasetRequest" | "connectionRequest" | "accountApproved" | "accountRefused" | "requestAnswered" | "addedToTeam" | "datasetShared" | "newConnection";

/** What one argument of a tool is filled with. "ticket" is what the first tool gave back, "decision" the answer with its reason, "notice" what became of an answer in the ticket. */
export type Fill = { from: "title" | "text" | "link" | "team" | "person" | "ticket" | "decision" | "notice" } | { from: "fixed"; value: string };
export interface ToolCall { tool: string; fills: Record<string, Fill> }
export interface Tool {
  name: string;
  about: string | null;
  /** False when the tool says that it changes something. Null when it does not say. */
  reads: boolean | null;
  params: { name: string; required: boolean; about: string | null }[];
}
/** One field of what a tool gave back, such as "issue.id". */
export interface Found { path: string; value: string }
/** How answers in a ticket are read. An answer counts only when the address belongs to an account that may decide this request. */
export interface ReadCall extends ToolCall {
  emailAt: string;
  textAt: string;
  /** Writes into the same ticket, for an answer that was not counted. */
  tell: ToolCall;
}

/** An MCP server that takes notifications, such as a chat service or an issue tracker. */
export interface Way {
  id: string;
  name: string;
  address: string;
  /** The credential itself is never given out. */
  credentialSet: boolean;
  post: ToolCall;
  /** Where the first tool gives the number of the ticket. Needed by the two below. */
  ticketAt: string | null;
  /** Called when a request was decided. Null when nothing should happen then. */
  close: ToolCall | null;
  /** Requests can be decided by an answer in the ticket. Null when they cannot. */
  read: ReadCall | null;
}

export interface Failure {
  id: string;
  event: NotifyEvent;
  /** The name of the way, or null for mail. */
  way: string | null;
  at: string;
  tries: number;
  problem: "noAnswer" | "refused" | "unknown";
  /** Null when the server has given up. */
  nextAt: string | null;
}

/** @pending All of it. */
export interface NotifySettings {
  mailWorks: boolean;
  ways: Way[];
  /** Only those that can happen here, in the order of `NotifyEvent`. `to` holds ids of ways. */
  events: { id: NotifyEvent; mail: boolean; to: string[] }[];
  /** The newest first. What caused them was done all the same. */
  failures: Failure[];
}

export type NotifyProblem = "notAllowed" | "addressRefused" | "noAnswer" | "wrongCredential" | "toolFailed" | "changed" | "offline" | "unknown";
export type NotifyAnswer<Value = NotifySettings> = { ok: true; value: Value } | { ok: false; problem: NotifyProblem };
/** Without an id it is new. A credential that is left out stays as it is, but only for the same address. */
export interface WayChange { id?: string; name: string; address: string; credential?: string; post: ToolCall; ticketAt: string | null; close: ToolCall | null; read: ReadCall | null }

export interface NotifyServer {
  load(): Promise<NotifyAnswer>;
  choose(event: NotifyEvent, mail: boolean, to: string[]): Promise<NotifyAnswer>;
  /** Asks the MCP server what it can do, and saves nothing. */
  tools(at: { id?: string; address: string; credential?: string }): Promise<NotifyAnswer<Tool[]>>;
  /** Sends an example with what is written here, and saves nothing. Gives what the tool answered. */
  test(way: WayChange): Promise<NotifyAnswer<Found[]>>;
  /** Reads the answers in one ticket, and saves and decides nothing. */
  tryRead(way: WayChange, read: ToolCall, ticket: string): Promise<NotifyAnswer<Found[]>>;
  saveWay(way: WayChange): Promise<NotifyAnswer>;
  removeWay(id: string): Promise<NotifyAnswer>;
  retry(failureId: string): Promise<NotifyAnswer>;
}

/** @pending How the server sends mail. For its administrators. */
export interface MailSettings {
  host: string;
  port: number;
  security: "tls" | "starttls" | "none";
  account: string;
  /** Kept encrypted and never given out. */
  passwordSet: boolean;
  from: string;
  /** Where the links in messages lead. */
  linkAddress: string;
  changed: { byEmail: string; at: string } | null;
}
export type MailChange = Omit<MailSettings, "passwordSet" | "changed"> & { password?: string };
export type MailProblem = "notAllowed" | "noAnswer" | "wrongAccount" | "noSecurity" | "senderRefused" | "offline" | "unknown";
export type MailAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: MailProblem };
export interface MailServer {
  /** Null while mail was never set up. */
  load(): Promise<MailAnswer<MailSettings | null>>;
  save(change: MailChange): Promise<MailAnswer<MailSettings>>;
  /** Sends one to the person who asks, with what is written here, and saves nothing. */
  test(change: MailChange): Promise<MailAnswer<null>>;
}
