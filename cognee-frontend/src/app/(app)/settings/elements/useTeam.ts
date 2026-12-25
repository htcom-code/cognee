"use client";

import { NO_CAPABILITIES, type WorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
import { useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { useTeamCapabilities } from "./useTeamCapabilities";

interface CurrentTeam {
  /** The team the signed-in user works in, or null for their own space. */
  teamId: string | null;
  can: WorkspaceCapabilities;
  /** The server has not said yet what the user may do. */
  isLoading: boolean;
}

export function useTeam(): CurrentTeam {
  const { tenant } = useTenant();
  const teamId = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant.tenant_id : null;
  const { data: can = NO_CAPABILITIES, isLoading } = useTeamCapabilities(teamId);
  return { teamId, can, isLoading };
}
