"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getMcpAccess, type McpAccess } from "@/modules/permissions/teamSettings";
import { TEAMS_KEY } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";

/** What MCP may do for the signed-in user in a team, or with null in their own space. */
export function useMcpAccess(teamId: string | null, enabled = true): UseQueryResult<McpAccess> {
  const { localInstance } = useCogniInstance();
  return useQuery({ queryKey: [...TEAMS_KEY, teamId, "mcp"], queryFn: () => getMcpAccess(teamId, localInstance), enabled, retry: false });
}
