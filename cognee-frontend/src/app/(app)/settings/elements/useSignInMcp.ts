"use client";

import type { McpAccess } from "@/modules/permissions/teamSettings";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import { useMcpAccess } from "./useMcpAccess";
import { useWorkingTeam } from "./useWorkingTeam";

interface SignInMcp {
  /** Set on a server with an MCP address that one signs in to: the one way to connect an AI tool there. */
  mcp: McpAccess | null;
  isLoading: boolean;
  isError: boolean;
}

/** Whether AI tools connect by signing in at this server's MCP address, or each with steps of its own. */
export function useSignInMcp(): SignInMcp {
  const { data, isLoading, isError } = useMcpAccess(useWorkingTeam()?.tenant_id ?? null, !isCloudEnvironment());
  return { mcp: data?.serverUrl && data.browserSignIn ? data : null, isLoading, isError };
}
