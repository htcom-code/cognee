import type { MemberLevel } from "../members/types";
import type { TeamLevel } from "../share/types";

export interface Member {
  id: string;
  /** The address of a person, or the name of a system account. */
  email: string;
  name: string | null;
  isSystem: boolean;
  isOwner: boolean;
  isYou: boolean;
  level: MemberLevel;
}

export interface TeamMembers {
  team: { id: string; name: string };
  /**
   * The owner first, then by name.
   * @pending Only those who manage the team can read the members today. Everybody in it needs to see who to ask.
   */
  members: Member[];
  /** Adds and removes people and sets what they may do. */
  mayManage: boolean;
  /** Only the owner makes admins, changes them and removes them. */
  mayMakeAdmins: boolean;
}

export interface TeamDatasetRow {
  id: string;
  name: string;
  owner: { email: string; isYou: boolean };
  teamLevel: TeamLevel | null;
  mayShare: boolean;
}

export type TeamProblem = "notAllowed" | "gone" | "offline" | "unknown";
export type TeamAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: TeamProblem };

export interface TeamServer {
  members(teamId: string): Promise<TeamAnswer<TeamMembers>>;
  /** Those shared with the whole team, and those the signed-in person may still share with it, by name. */
  datasets(teamId: string): Promise<TeamAnswer<TeamDatasetRow[]>>;
  setLevel(teamId: string, memberId: string, level: MemberLevel): Promise<TeamAnswer<null>>;
  remove(teamId: string, memberId: string): Promise<TeamAnswer<null>>;
}
