import type { MemberLevel } from "../members/types";
import type { DatasetLevel, TeamLevel } from "../share/types";

/**
 * What a member asks their team for, and what its owner and admins decide.
 */

/** What somebody wants. A dataset is described in their own words: they do not see the names of what is not shared with them. */
export type Wanted =
  | { kind: "level"; level: "write" }
  | { kind: "dataset"; about: string; level: TeamLevel };

export interface OwnRequest {
  id: string;
  wanted: Wanted;
  message: string | null;
  state: "waiting" | "accepted" | "rejected";
  askedAt: string;
  decidedAt: string | null;
  /** What was written with the decision. */
  reason: string | null;
  /** What was given, which can be less than what was wanted. Null unless accepted. */
  given: Given | null;
}

export interface TeamAccess {
  team: { id: string; name: string };
  level: MemberLevel;
  /** The owner first, then the admins by name: the people who decide. */
  askWhom: { name: string | null; email: string; isOwner: boolean }[];
  /** The newest first. Those that were decided stay until the person puts them away. */
  requests: OwnRequest[];
}

/** A request as those who decide it see it. */
export interface TeamRequest {
  id: string;
  person: { name: string | null; email: string };
  /** What they may do in the team now, or null for somebody who asks to join. */
  level: MemberLevel | null;
  wanted: Wanted | { kind: "join" };
  message: string | null;
  askedAt: string;
}

export type Given =
  | { kind: "level"; level: MemberLevel }
  | { kind: "dataset"; dataset: { id: string; name: string }; level: DatasetLevel };

export interface TeamRequests {
  /** The oldest first. They do not depend on whether outsiders can ask to join. */
  requests: TeamRequest[];
  /** Those the signed-in person may share, by name. */
  datasets: { id: string; name: string }[];
  /** Whether people outside the team see its name and can ask to join. Off until somebody turns it on. */
  openToJoin: boolean;
}

/** `decided`: somebody else was faster, or the request was withdrawn. `hasMore`: the person can do more than that already. */
export type RequestProblem = "notAllowed" | "decided" | "hasMore" | "alreadyAsked" | "offline" | "unknown";
export type RequestAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: RequestProblem };

export interface RequestsServer {
  mine(teamId: string): Promise<RequestAnswer<TeamAccess>>;
  /** Answers with the state after it, as the others do. */
  ask(teamId: string, request: { wanted: Wanted; message: string | null }): Promise<RequestAnswer<TeamAccess>>;
  /** Takes back one that waits. `decided` when somebody decided it just then. */
  withdraw(teamId: string, requestId: string): Promise<RequestAnswer<TeamAccess>>;
  /** Puts away one that was decided, once its answer was read. */
  close(teamId: string, requestId: string): Promise<RequestAnswer<TeamAccess>>;
  /** For the owner and the admins. */
  open(teamId: string): Promise<RequestAnswer<TeamRequests>>;
  /** Somebody who asks to join gets a level. The access never opens a dataset by itself. */
  accept(teamId: string, requestId: string, given: Given, reason: string | null): Promise<RequestAnswer<TeamRequests>>;
  reject(teamId: string, requestId: string, reason: string | null): Promise<RequestAnswer<TeamRequests>>;
  /** Answers with what holds after it. Requests that wait stay when it is turned off. */
  setOpenToJoin(teamId: string, openToJoin: boolean): Promise<RequestAnswer<boolean>>;
}
