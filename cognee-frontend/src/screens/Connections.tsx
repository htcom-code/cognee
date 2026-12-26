"use client";

import { ConnectionsPage, ConsentPage, type ConnectionTab } from "@cognee-ui/screens";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { connectionsServer, consentServer } from "./servers/connections";

export const ConnectionsScreen = ({ tab }: { tab: ConnectionTab }) => <ConnectionsPage server={connectionsServer} tab={tab} />;

export function ConsentScreen() {
  const ticket = useSearchParams().get("ticket") ?? "";
  // The tool's answer goes to another address, so this is no step within the app.
  const server = useMemo(() => consentServer(ticket, (to) => window.location.assign(to)), [ticket]);
  return <ConsentPage server={server} />;
}
