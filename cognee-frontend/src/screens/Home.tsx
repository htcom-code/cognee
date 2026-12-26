"use client";

import { HomePage, useApp } from "@cognee-ui/screens";
import { startServer } from "./servers/start";

export default function Home() {
  const { teamId } = useApp();
  return teamId && <HomePage server={startServer} teamId={teamId} />;
}
