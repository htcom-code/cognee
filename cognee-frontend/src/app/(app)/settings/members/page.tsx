export const dynamic = "force-dynamic";

import selfHostedOnly from "../elements/selfHostedOnly";
import WorkingTeamRedirect from "../elements/WorkingTeamRedirect";

export default function Page() {
  selfHostedOnly();
  return <WorkingTeamRedirect tab="members" />;
}
