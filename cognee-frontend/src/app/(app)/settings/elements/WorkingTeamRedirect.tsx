"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useTenant } from "@/modules/tenant/TenantProvider";
import { teamPath, type TeamTab } from "./teamTabs";
import { useWorkingTeam } from "./useWorkingTeam";

/** For the addresses from before each team had a page: they were about the team one works in. */
export default function WorkingTeamRedirect({ tab }: { tab: TeamTab }): null {
  const router = useRouter();
  const { tenant } = useTenant();
  const team = useWorkingTeam();
  const path = team ? teamPath(team.tenant_id, tab) : "/settings/teams";
  const isKnown = tenant !== null;
  useEffect(() => {
    if (isKnown) router.replace(path);
  }, [isKnown, path, router]);
  return null;
}
