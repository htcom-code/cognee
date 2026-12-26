import type { DatasetSharing, Grant, OtherWay, Principal, PrincipalKind, ShareChange, ShareServer } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";
import { levelOf, permissionsOf, teamLevelOf } from "./levels";

interface PrincipalBody { id: string; name: string; kind: PrincipalKind; created_by: string | null; reads_only: boolean }
interface SharingBody {
  dataset: { id: string; name: string };
  team: { id: string; name: string; member_count: number; permissions: string[]; may_share: boolean } | null;
  grants: (PrincipalBody & { is_owner: boolean; is_you: boolean; permissions: string[]; still_through: OtherWay[] })[];
  roles: { id: string; name: string; member_count: number; permissions: string[] }[];
  candidates: PrincipalBody[];
}

const PROBLEMS = { 403: "notAllowed", 404: "gone" } as const;

const toPrincipal = (one: PrincipalBody): Principal => ({
  id: one.id, kind: one.kind, name: one.name, createdBy: one.created_by, readsOnly: one.reads_only,
});

function toSharing({ dataset, team, grants, roles, candidates }: SharingBody): DatasetSharing {
  return {
    dataset,
    team: team && {
      id: team.id, name: team.name, memberCount: team.member_count, level: teamLevelOf(team.permissions), mayShare: team.may_share,
    },
    grants: grants.map((one): Grant => ({
      principal: toPrincipal(one), level: levelOf(one.permissions), isOwner: one.is_owner, isYou: one.is_you, otherWays: one.still_through,
    })),
    roles: roles.map((one) => ({ id: one.id, name: one.name, memberCount: one.member_count, level: levelOf(one.permissions) })),
    candidates: candidates.map(toPrincipal),
  };
}

/** `teamId` is the team of the dataset, which a change for everybody names. */
function toChange(change: ShareChange, teamId: string) {
  const principalId = change.to === "team" ? teamId : change.to === "role" ? change.roleId : change.principalId;
  return { principalId, permissions: permissionsOf(change.level) };
}

export function shareServer(teamId: string): ShareServer {
  return {
    async load(datasetId) {
      const answer = await ask<SharingBody>("GET", `/v1/permissions/datasets/${datasetId}/sharing`);
      return answer.ok ? { ok: true, sharing: toSharing(answer.body) } : { ok: false, problem: problemOf(answer.status, PROBLEMS) };
    },
    async save(datasetId, changes) {
      const answer = await ask<SharingBody | null>("PUT", `/v1/permissions/datasets/${datasetId}/sharing`, {
        changes: changes.map((change) => toChange(change, teamId)),
      });
      return answer.ok ? { ok: true, sharing: answer.body && toSharing(answer.body) } : { ok: false, problem: problemOf(answer.status, PROBLEMS) };
    },
  };
}
