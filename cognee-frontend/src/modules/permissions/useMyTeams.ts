"use client";

import { queryOptions, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getMyTeams, type Team } from "@/modules/permissions/teams";
import { localInstance } from "@/modules/tenant/TenantContext";

/** Everything about teams lies below this key, so that a change of one refreshes the list too. */
export const TEAMS_KEY = ["settings-teams"] as const;
// The server sends no mail, so what waits for a decision shows up here by itself.
const REFRESH_MS = 60_000;

export const myTeamsQuery = queryOptions({
  queryKey: TEAMS_KEY,
  queryFn: () => getMyTeams(localInstance),
  refetchInterval: REFRESH_MS,
  retry: false,
});

/** The teams the signed-in user belongs to, and what they may do in each. */
export function useMyTeams(): UseQueryResult<Team[]> {
  return useQuery(myTeamsQuery);
}
