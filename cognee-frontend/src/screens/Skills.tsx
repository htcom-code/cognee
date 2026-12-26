"use client";

import { SkillsPage } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { skillPlace } from "./places";
import { skillServer } from "./servers/skills";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Skills({ children }: { children: ReactNode }) {
  const { rest = [] } = useParams<{ rest?: string[] }>();
  const open = skillPlace(rest.map(decodeURIComponent));
  return open === undefined ? children : <SkillsPage server={skillServer} open={open} />;
}
