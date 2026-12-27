"use client";

import { AddMembersDialog, RequestList, ShareDialog, TeamPage, TeamRecord, TeamSettings, useApp, type TeamTab } from "@cognee-ui/screens";
import { useMemo } from "react";
import { TeamNotifications } from "./Notifications";
import { addMembersServer } from "./servers/members";
import { auditServer } from "./servers/records";
import { requestsServer } from "./servers/requests";
import { shareServer } from "./servers/share";
import { teamServer } from "./servers/team";
import { teamSettingsServer } from "./servers/team-settings";

export default function Team({ tab }: { tab: TeamTab }) {
  const { teamId, teams } = useApp();
  const share = useMemo(() => shareServer(teamId ?? ""), [teamId]);
  const audit = useMemo(() => auditServer(teamId), [teamId]);
  const team = teams.find(({ id }) => id === teamId);
  if (!team) return null;
  return (
    <TeamPage server={teamServer} teamId={team.id} tab={tab}
      renderAdd={(onClose) => <AddMembersDialog server={addMembersServer} team={team} onClose={onClose} />}
      renderShare={(dataset, onClose) => <ShareDialog server={share} dataset={dataset} onClose={onClose} />}
      renderRequests={(onDecided) => <RequestList server={requestsServer} teamId={team.id} onDecided={onDecided} />}
      renderNotifications={() => <TeamNotifications teamId={team.id} />}
      renderRecord={() => <TeamRecord server={audit} />}
      renderSettings={() => <TeamSettings server={teamSettingsServer} teamId={team.id} />} />
  );
}
