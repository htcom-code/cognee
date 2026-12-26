import type { DatasetLevel, TeamLevel } from "../share/types";

/** What the dialog to add people to a team needs from a server. */

/** What a member may do in the team at most, whatever is shared with them. */
export type MemberLevel = "read" | "write" | "admin";

/** An approved account that is not in the team yet. */
export interface Account {
  id: string;
  email: string;
  /** Null when the person never gave one. */
  name: string | null;
}

export interface TeamDataset {
  id: string;
  name: string;
  ownerEmail: string;
  /** What the whole team may do with it. New members have it at once, so it needs no share. */
  teamLevel: TeamLevel | null;
}

export interface AddMembersData {
  team: { id: string; name: string };
  /** By name, or by address where there is no name. */
  accounts: Account[];
  /** Only the owner of a team makes admins. */
  mayMakeAdmins: boolean;
  /** Those the signed-in person may share, by name. Empty while they work in another team. */
  datasets: TeamDataset[];
}

export interface NewMember {
  accountId: string;
  /** The first value in the dialog is "read". */
  level: MemberLevel;
}

export interface DatasetShare {
  datasetId: string;
  /** To each of the new members, personally. */
  level: DatasetLevel;
}

export interface AddMembersRequest {
  members: NewMember[];
  /** Empty when nothing is shared in the same step. */
  shares: DatasetShare[];
}

export type AddMembersProblem = "notAllowed" | "accountGone" | "alreadyMember" | "datasetGone" | "offline" | "unknown";

export type AddMembersLoad = { ok: true; data: AddMembersData } | { ok: false; problem: "notAllowed" | "gone" | "offline" | "unknown" };
export type AddMembersResult = { ok: true; added: Account[] } | { ok: false; problem: AddMembersProblem };

export interface AddMembersServer {
  load(teamId: string): Promise<AddMembersLoad>;
  /** All of it or nothing. */
  add(teamId: string, request: AddMembersRequest): Promise<AddMembersResult>;
}
