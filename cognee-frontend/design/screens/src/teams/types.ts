import type { MemberLevel } from "../members/types";
import type { Standing, StartProblem } from "../start/types";

/** The teams of a person who is in one already, and the ways into another. */
export interface OwnTeams {
  teams: { id: string; name: string; ownerEmail: string; isOwner: boolean; level: MemberLevel }[];
  openTeams: Standing["openTeams"];
  /** For who manages a team, and for administrators of the server. */
  mayCreate: boolean;
}

export type TeamsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: StartProblem };

export interface TeamsServer {
  list(): Promise<TeamsAnswer<OwnTeams>>;
  askToJoin(teamId: string): Promise<TeamsAnswer<OwnTeams>>;
  /** Takes back a request that waits. */
  withdraw(teamId: string): Promise<TeamsAnswer<OwnTeams>>;
  /** The person owns it, and goes on working where they are. */
  create(name: string): Promise<TeamsAnswer<{ teamId: string; all: OwnTeams }>>;
}
