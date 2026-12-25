"use client";

import { useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID, type Tenant } from "@/modules/tenant/types";

/** The team the signed-in user works in, or null for their own space. It is changed in the header only. */
export function useWorkingTeam(): Tenant | null {
  const { tenant } = useTenant();
  return tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant : null;
}
