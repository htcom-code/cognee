"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getMyCapabilities } from "@/modules/permissions/workspaceAdmins";
import { toWorkspaceCapabilities, type WorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";

export const TEAMS_KEY = ["settings-teams"] as const;

/** What the signed-in user may do in a team, or nothing to ask when they work in none. */
export function useTeamCapabilities(teamId: string | null): UseQueryResult<WorkspaceCapabilities> {
  const { localInstance } = useCogniInstance();
  return useQuery({
    queryKey: [...TEAMS_KEY, teamId, "capabilities"],
    queryFn: async () => toWorkspaceCapabilities(await getMyCapabilities(teamId ?? "", localInstance)),
    enabled: teamId !== null,
    retry: false,
  });
}
