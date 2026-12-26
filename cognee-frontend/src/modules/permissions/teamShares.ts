import { DATASET_PERMISSIONS, type DatasetPermission } from "@/modules/permissions/accessLevels";
import { asPermissions, asRecords, asString } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

// A dataset shared with a whole team is a grant to the team itself, which reaches every
// member, the later ones too. It takes managing the team; its dataset's owner can end it.

export interface TeamShare {
  id: string;
  name: string;
  ownerId: string | null;
  permissions: DatasetPermission[];
}

/** The datasets shared with everybody in a team. */
export async function getTeamShares(teamId: string, instance: CogneeInstance): Promise<TeamShare[]> {
  const shares = new Map<string, TeamShare>();
  await Promise.all(DATASET_PERMISSIONS.map(async (permission) => {
    const response = await instance.fetch(`/v1/permissions/principals/${teamId}/datasets?permission_name=${permission}&tenant_id=${teamId}`);
    for (const dataset of asRecords(await response.json())) {
      const id = asString(dataset.id);
      if (!id) continue;
      const share = shares.get(id) ?? { id, name: asString(dataset.name) ?? id, ownerId: asString(dataset.ownerId), permissions: [] };
      share.permissions.push(permission);
      shares.set(id, share);
    }
  }));
  return [...shares.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Somebody a dataset was given to personally. */
export interface PersonalGrant {
  id: string;
  /** The address of a person, or the name of an agent or a system account. */
  name: string;
  kind: "person" | "agent" | "system";
  isOwner: boolean;
  permissions: DatasetPermission[];
  /** What else lets them read it, and still does when this grant ends. */
  stillThrough: ("team" | "role" | "agent")[];
}

const KINDS = ["person", "agent", "system"] as const;
const WAYS = ["team", "role", "agent"] as const;

/** Everybody the dataset was given to personally, its owner first. Needs share on it. */
export async function getPersonalGrants(datasetId: string, instance: CogneeInstance): Promise<PersonalGrant[]> {
  const body: unknown = await (await instance.fetch(`/v1/permissions/datasets/${datasetId}/grants`)).json();
  return asRecords(body).map((row) => {
    const ways: unknown = row.still_through;
    return {
      id: asString(row.id) ?? "",
      name: asString(row.name) ?? "",
      kind: KINDS.find((kind) => kind === row.kind) ?? "person",
      isOwner: row.is_owner === true,
      permissions: asPermissions(row.permissions),
      stillThrough: Array.isArray(ways) ? WAYS.filter((way) => ways.includes(way)) : [],
    };
  });
}

/** The system accounts of the dataset's team, with what each was given on it. Needs share on it. */
export async function getSystemGrants(
  datasetId: string,
  instance: CogneeInstance,
): Promise<{ id: string; name: string; permissions: DatasetPermission[] }[]> {
  const body: unknown = await (await instance.fetch(`/v1/permissions/datasets/${datasetId}/system-accounts`)).json();
  return asRecords(body).map((row) => ({ id: asString(row.id) ?? "", name: asString(row.name) ?? "", permissions: asPermissions(row.permissions) }));
}

/** Leave a team, or a system account, with exactly these permissions given to it on a dataset, or none. */
export async function setShare(
  principalId: string,
  datasetId: string,
  permissions: readonly DatasetPermission[],
  instance: CogneeInstance,
): Promise<void> {
  const change = (method: "POST" | "DELETE", permission: DatasetPermission) =>
    instance.fetch(`/v1/permissions/datasets/${principalId}?permission_name=${permission}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([datasetId]),
    });
  for (const permission of permissions) await change("POST", permission);
  // Last, and "share" as the very last: whoever lowers their own share needs it until then.
  for (const permission of DATASET_PERMISSIONS) {
    if (!permissions.includes(permission)) await change("DELETE", permission);
  }
}
