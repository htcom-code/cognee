import type { Team } from "@/modules/permissions/teams";

export const TEAM_TABS = ["members", "requests", "shares", "llm", "mcp", "history"] as const;
export type TeamTab = (typeof TEAM_TABS)[number];

// Only a server that approves accounts takes requests and keeps their history.
const WITH_APPROVAL: readonly TeamTab[] = ["requests", "history"];

/** What the signed-in user finds on the page of a team. The server refuses the rest all the same. */
export function visibleTabs(team: Team, approvalRequired: boolean): TeamTab[] {
  if (team.access !== "admin") return ["mcp"];
  return TEAM_TABS.filter((tab) => approvalRequired || !WITH_APPROVAL.includes(tab));
}

export function teamPath(teamId: string, tab?: TeamTab): string {
  return `/settings/teams/${teamId}${tab ? `/${tab}` : ""}`;
}
