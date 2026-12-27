"use client";

import { SettingsPage, TeamsPage, useAnswer } from "@cognee-ui/screens";
import { useContext } from "react";
import { Administers, AskTeamsAgain } from "./administers";
import { extractionServer } from "./servers/methods";
import { teamsServer } from "./servers/teams";

export default function Settings() {
  const administers = useContext(Administers);
  const { answer } = useAnswer(() => extractionServer.read(), "settings");
  // The list waits, so that no line comes into it under the finger.
  return answer && <SettingsPage teams administers={administers} builds={!answer.ok || answer.value.mayAdd} />;
}

export function TeamsScreen() {
  return <TeamsPage server={teamsServer} onTeams={useContext(AskTeamsAgain)} />;
}
