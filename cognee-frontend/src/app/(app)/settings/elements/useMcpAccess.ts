"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getMcpAccess, type McpAccess } from "@/modules/permissions/teamSettings";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { TEAMS_KEY } from "./useTeamCapabilities";

export const MCP_KEY = [...TEAMS_KEY, "mcp"] as const;

export function useMcpAccess(): UseQueryResult<McpAccess> {
  const { localInstance } = useCogniInstance();
  return useQuery({ queryKey: MCP_KEY, queryFn: () => getMcpAccess(localInstance), retry: false });
}
