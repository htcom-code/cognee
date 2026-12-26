"use client";

import { MailPage, NotifyPage } from "@cognee-ui/screens";
import { useMemo } from "react";
import { mailServer } from "./servers/mail";
import { notifyServer } from "./servers/notifications";

const ofServer = notifyServer(null);

export const NotificationsScreen = () => <NotifyPage server={ofServer} scope="server" />;
export const MailScreen = () => <MailPage server={mailServer} />;

export function TeamNotifications({ teamId }: { teamId: string }) {
  const server = useMemo(() => notifyServer(teamId), [teamId]);
  return <NotifyPage server={server} scope="team" />;
}
