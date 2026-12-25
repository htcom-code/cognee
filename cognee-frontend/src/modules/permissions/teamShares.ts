import { DATASET_PERMISSIONS, type DatasetPermission } from "@/modules/permissions/accessLevels";
import { asRecords, asString } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

// A dataset shared with a whole team is a grant to the team itself, which reaches every
// member, the later ones too. It takes managing the team; its dataset's owner can end it.

export interface TeamShare {
  id: string;
  name: string;
  ownerId: string | null;
  permissions: DatasetPermission[];
}

/** The datasets shared with everybody in the team the signed-in user works in. */
export async function getTeamShares(teamId: string, instance: CogneeInstance): Promise<TeamShare[]> {
  const shares = new Map<string, TeamShare>();
  await Promise.all(DATASET_PERMISSIONS.map(async (permission) => {
    const response = await instance.fetch(`/v1/permissions/principals/${teamId}/datasets?permission_name=${permission}`);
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

/** Leave everybody in the team with exactly these permissions on a dataset through the team, or none. */
export async function setTeamShare(
  teamId: string,
  datasetId: string,
  permissions: readonly DatasetPermission[],
  instance: CogneeInstance,
): Promise<void> {
  const change = (method: "POST" | "DELETE", permission: DatasetPermission) =>
    instance.fetch(`/v1/permissions/datasets/${teamId}?permission_name=${permission}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([datasetId]),
    });
  for (const permission of DATASET_PERMISSIONS) {
    if (!permissions.includes(permission)) await change("DELETE", permission);
  }
  for (const permission of permissions) await change("POST", permission);
}
