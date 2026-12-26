import type { MemberLevel } from "../members/types";
import type { DatasetLevel } from "../share/types";

/** What somebody needs between signing up and their first dataset. */

export type StartProblem = "notAllowed" | "alreadyAsked" | "gone" | "nameTaken" | "offline" | "unknown";
export type StartAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: StartProblem };

export interface Standing {
  /** Of the account, on this server. */
  state: "waiting" | "rejected" | "approved";
  askedAt: string;
  /** What the administrator wrote. Null when nothing was written, and while it waits. */
  reason: string | null;
  /** Those the person is in already. */
  teams: { id: string; name: string }[];
  /** Of the server. The first one on a new server is in no team, and has to make one. */
  isAdministrator: boolean;
  /** Those that take requests to join, with what became of a request. Also while the account waits. */
  openTeams: { id: string; name: string; asked: "waiting" | "rejected" | null }[];
}

export interface Home {
  team: { id: string; name: string; memberCount: number; ownerEmail: string };
  level: MemberLevel;
  /** Everything the person can read here, the newest first. */
  datasets: { id: string; name: string; ownerEmail: string; isYours: boolean; level: DatasetLevel; documentCount: number }[];
  /** @pending They asked at least one question, here or through a tool. */
  hasAsked: boolean;
  /** @pending At least one tool is connected to their account. */
  hasConnected: boolean;
}

export interface StartServer {
  standing(): Promise<StartAnswer<Standing>>;
  /** After a refusal. Answers with the state after it. */
  askAgain(message: string | null): Promise<StartAnswer<Standing>>;
  askToJoin(teamId: string): Promise<StartAnswer<Standing>>;
  /** For an administrator of the server. They own the team, and work in it from now on. */
  createTeam(name: string): Promise<StartAnswer<Standing>>;
  /** @pending In one answer. Today it takes several calls. */
  home(teamId: string): Promise<StartAnswer<Home>>;
}
