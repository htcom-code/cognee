"use client";

import { SettingsPage, useAnswer } from "@cognee-ui/screens";
import { useContext } from "react";
import { Administers } from "./administers";
import { extractionServer } from "./servers/methods";

export default function Settings() {
  const administers = useContext(Administers);
  const { answer } = useAnswer(() => extractionServer.read(), "settings");
  // The list waits, so that no line comes into it under the finger.
  return answer && <SettingsPage administers={administers} builds={!answer.ok || answer.value.mayAdd} />;
}
