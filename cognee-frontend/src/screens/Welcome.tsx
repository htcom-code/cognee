"use client";

import { WelcomePage } from "@cognee-ui/screens";
import { startServer } from "./servers/start";

export default function Welcome() {
  return <WelcomePage server={startServer} />;
}
