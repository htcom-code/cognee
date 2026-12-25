export const dynamic = "force-dynamic";

import selfHostedOnly from "../../elements/selfHostedOnly";
import TeamPage from "../../elements/TeamPage";

export default async function Page({ params }: { params: Promise<{ teamId: string }> }) {
  selfHostedOnly();
  const { teamId } = await params;
  return <TeamPage teamId={teamId} />;
}
