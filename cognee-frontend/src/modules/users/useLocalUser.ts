"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import localFetch from "@/modules/instances/localFetch";
import isCloudEnvironment from "@/utils/isCloudEnvironment";

export interface LocalUser {
  email: string;
  /** The administrator of the whole server. */
  is_superuser: boolean;
}

/** The account signed in to a self-hosted server, which knows people by their address only. */
export function useLocalUser(): UseQueryResult<LocalUser> {
  return useQuery({
    queryKey: ["local-user"],
    queryFn: async (): Promise<LocalUser> => (await localFetch("/v1/users/me")).json(),
    staleTime: Infinity,
    retry: false,
    enabled: !isCloudEnvironment(),
  });
}
