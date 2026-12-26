import type { DatasetLevel, TeamLevel } from "@cognee-ui/screens";

// The server keeps permissions, the screens show levels. Each level includes the one before.
const PERMISSIONS: Record<DatasetLevel, readonly string[]> = {
  view: ["read"],
  edit: ["read", "write"],
  editAndDelete: ["read", "write", "delete"],
};

export function permissionsOf(level: DatasetLevel | null): readonly string[] {
  return level === null ? [] : PERMISSIONS[level];
}

/** The level that is exactly these permissions. Null for any other set, so that no change hides in it. */
export function levelOf(permissions: readonly string[]): DatasetLevel | null {
  const held = new Set(permissions);
  const levels = Object.keys(PERMISSIONS) as DatasetLevel[];
  return levels.find((level) => PERMISSIONS[level].length === held.size && PERMISSIONS[level].every((one) => held.has(one))) ?? null;
}

/** What a whole team has. Deleting is not offered to a team, and somebody who may delete may edit. */
export function teamLevelOf(permissions: readonly string[]): TeamLevel | null {
  if (permissions.includes("write")) return "edit";
  return permissions.includes("read") ? "view" : null;
}
