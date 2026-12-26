"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import ConnectAgent from "@/app/(app)/settings/elements/ConnectAgent";
import { useSignInMcp } from "@/app/(app)/settings/elements/useSignInMcp";
import { isAgentIntegrationKey } from "@/modules/agents/getAgentConnections";
import { agentCards } from "@/modules/integrations/agentCards";
import SetupConnectorSection from "./SetupConnectorSection";
import { useAgentConnectionStatus } from "./useAgentConnectionStatus";

/**
 * The agents to connect. Where one signs in there are no steps for each of them, but the
 * plugins that are connected already keep their card and status.
 */
export default function AgentsSection(): ReactElement {
  const tCon = useTranslations("connectors");
  const { mcp } = useSignInMcp();
  const { connected, lastSeenAt, running, loading } = useAgentConnectionStatus();
  const cards = agentCards(tCon);
  const connectedPlugins = cards.filter(({ key }) => isAgentIntegrationKey(key) && connected[key]);
  const grid = (shown: typeof cards) => (
    <SetupConnectorSection cards={shown} section="agents" connectedKeys={connected} lastSeenByAgent={lastSeenAt} runningAgents={running} loading={loading} />
  );
  return (
    <>
      <ConnectAgent>{grid(cards)}</ConnectAgent>
      {mcp && connectedPlugins.length > 0 && grid(connectedPlugins)}
    </>
  );
}
