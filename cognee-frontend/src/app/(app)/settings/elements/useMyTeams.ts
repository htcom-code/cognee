"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getMyTeams, type Team } from "@/modules/permissions/teams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { TEAMS_KEY } from "./useTeamCapabilities";

/** The teams the signed-in user belongs to, and what they may do in each. */
export function useMyTeams(): UseQueryResult<Team[]> {
  const { localInstance } = useCogniInstance();
  return useQuery({ queryKey: TEAMS_KEY, queryFn: () => getMyTeams(localInstance), retry: false });
}
