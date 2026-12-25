export const dynamic = "force-dynamic";

import { notFound } from "next/navigation";
import selfHostedOnly from "../../../elements/selfHostedOnly";
import TeamPage from "../../../elements/TeamPage";
import { TEAM_TABS } from "../../../elements/teamTabs";

export default async function Page({ params }: { params: Promise<{ teamId: string; tab: string }> }) {
  selfHostedOnly();
  const { teamId, tab } = await params;
  const known = TEAM_TABS.find((name) => name === tab);
  if (!known) notFound();
  // A key for each: what was typed or paged through in one team does not show up in another.
  return <TeamPage key={teamId} teamId={teamId} tab={known} />;
}
