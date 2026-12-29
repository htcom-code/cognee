"use client";

import { SourcesPage } from "@cognee-ui/screens";
import { useParams, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { mcpServer } from "./servers/mcp";
import { returnedFrom, sourcePlace } from "./places";
import { sourcesServer } from "./servers/sources";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Sources({ children }: { children: ReactNode }) {
  const { rest = [] } = useParams<{ rest?: string[] }>(), said = useSearchParams();
  const place = sourcePlace(rest.map(decodeURIComponent));
  return place ? <SourcesPage server={sourcesServer} mcp={mcpServer} {...place} returned={returnedFrom(said)} /> : children;
}
