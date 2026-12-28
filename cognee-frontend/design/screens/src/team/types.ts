import type { MemberLevel } from "../members/types";
import type { TeamLevel } from "../share/types";
import type { TeamTools, ToolLimit } from "../team-settings/types";

export interface Member {
  id: string;
  /** The address of a person, or the name of a system account. */
  email: string;
  name: string | null;
  isSystem: boolean;
  isOwner: boolean;
  isYou: boolean;
  level: MemberLevel;
  /** What their AI tools may do at most, or null for what is usual in the team. Only for those who manage the team. */
  toolLimit?: ToolLimit | null;
}

/** An account of an AI tool. It is no member: it works in the team as long as the person who made it does. */
export interface TeamAgent {
  id: string;
  name: string;
  /** The address of that person. */
  createdBy: string;
  /** It has a key that has not run out. Without one it cannot do anything now. */
  hasKey: boolean;
  /** Null when it was never used. */
  lastUsedAt: string | null;
}

export interface TeamMembers {
  team: { id: string; name: string };
  /** The owner first, then by name. Everybody in the team sees them, to know who to ask. */
  members: Member[];
  /** Adds and removes people and sets what they may do. */
  mayManage: boolean;
  /** Only the owner makes admins, changes them and removes them. */
  mayMakeAdmins: boolean;
  /** Only for those who manage the team. Without it nothing is said of AI tools. */
  tools?: TeamTools;
  /** Only for those who manage the team, those without a key too. */
  agents?: TeamAgent[];
  /** How many requests wait for an answer. Only for those who manage the team. */
  waitingRequests?: number;
}

export interface TeamDatasetRow {
  id: string;
  name: string;
  owner: { email: string; isYou: boolean };
  teamLevel: TeamLevel | null;
  mayShare: boolean;
}

export type TeamProblem = "notAllowed" | "gone" | "ownsDatasets" | "offline" | "unknown";
export type TeamAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: TeamProblem };

export interface TeamServer {
  members(teamId: string): Promise<TeamAnswer<TeamMembers>>;
  /** Those shared with the whole team, and those the signed-in person may still share with it, by name. */
  datasets(teamId: string): Promise<TeamAnswer<TeamDatasetRow[]>>;
  setLevel(teamId: string, memberId: string, level: MemberLevel): Promise<TeamAnswer<null>>;
  /** Refuses the owner and admins to everybody but the owner. */
  setToolLimit?(teamId: string, memberId: string, limit: ToolLimit | null): Promise<TeamAnswer<null>>;
  /** The datasets the member owns in this team. Somebody else has to take care of them before the member can go. */
  owned(teamId: string, memberId: string): Promise<TeamAnswer<{ id: string; name: string }[]>>;
  /** `successorId`: a person of the team who may then do everything with all of them. The name of the owner stays as it is. Null when there are none. Answers "ownsDatasets" when there are some all the same. */
  remove(teamId: string, memberId: string, successorId: string | null): Promise<TeamAnswer<null>>;
}
