/** What the dialog to share a dataset needs from a server. The examples and the app use these same types. */

/** Each level includes the one before: read; read and write; read, write and delete. */
export type DatasetLevel = "view" | "edit" | "editAndDelete";

/** A whole team is never given the right to delete here. */
export type TeamLevel = Exclude<DatasetLevel, "editAndDelete">;

export type PrincipalKind = "person" | "agent" | "system";

/** What else lets somebody read the dataset, and still does when their own share ends. */
export type OtherWay = "team" | "role" | "agent";

/** Somebody a dataset can be shared with. */
export interface Principal {
  id: string;
  kind: PrincipalKind;
  /** The address of a person, or the name of an agent or a system account. */
  name: string;
  /** Tells agents with the same name apart: the address of the person who made it. Null for the others. */
  createdBy: string | null;
  /** The team lets them only read, so a higher level has no effect. */
  readsOnly: boolean;
}

export interface Grant {
  principal: Principal;
  /** Null for a set of permissions that is none of the levels. It stays until somebody chooses one. */
  level: DatasetLevel | null;
  isOwner: boolean;
  isYou: boolean;
  otherWays: OtherWay[];
}

/** A role that was given the dataset. Everybody with the role has it. */
export interface RoleGrant {
  id: string;
  name: string;
  memberCount: number;
  /** Null for a set of permissions that is none of the levels. */
  level: DatasetLevel | null;
}

export interface DatasetSharing {
  dataset: { id: string; name: string };
  /** Null for a dataset in nobody's team. */
  team: {
    id: string;
    name: string;
    memberCount: number;
    /** What everybody in the team may do with the dataset, or null when it is not shared with the team. */
    level: TeamLevel | null;
    /**
     * Only the owner and the admins of the team share with all of it, or raise what it has.
     * Everybody who sees this may lower or end it.
     */
    mayShare: boolean;
  } | null;
  /** The owner of the dataset first, then by name. What the owner has cannot be changed. */
  grants: Grant[];
  /** Those that have the dataset, by name. Here they can only be ended. */
  roles: RoleGrant[];
  /** Members of the team, agents and system accounts without a share of their own, by name. Approved accounts only. */
  candidates: Principal[];
}

/** A change for the whole team, for one principal or for a role. The level null ends the share. */
export type ShareChange =
  | { to: "team"; level: TeamLevel | null }
  | { to: "principal"; principalId: string; level: DatasetLevel | null }
  | { to: "role"; roleId: string; level: null };

/** The dialog shows its own text for each of these, and never a text of the server. */
export type ShareProblem = "notAllowed" | "gone" | "offline" | "unknown";

export type ShareLoad = { ok: true; sharing: DatasetSharing } | { ok: false; problem: ShareProblem };

/** Null after a change that took away the right of the signed-in person to share: it was saved, and there is nothing left to show them. */
export type ShareResult = { ok: true; sharing: DatasetSharing | null } | { ok: false; problem: ShareProblem };

export interface ShareServer {
  load(datasetId: string): Promise<ShareLoad>;
  /** All changes or none, and then the state after them. */
  save(datasetId: string, changes: ShareChange[]): Promise<ShareResult>;
}
