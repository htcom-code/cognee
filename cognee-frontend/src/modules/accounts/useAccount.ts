"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { localInstance } from "@/modules/tenant/TenantContext";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import { getAccount, type Account } from "./accounts";

export const ACCOUNT_KEY = ["account"] as const;
// The server sends no mail, so what waits for a decision shows up here by itself.
const REFRESH_MS = 60_000;

/** The signed-in account of a self-hosted server, with what waits for its decision. */
export function useAccount(): UseQueryResult<Account> {
  return useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: () => getAccount(localInstance),
    refetchInterval: REFRESH_MS,
    retry: false,
    enabled: !isCloudEnvironment(),
  });
}
