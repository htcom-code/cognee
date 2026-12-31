"use client";

import { McpSourcesPage } from "@cognee-ui/screens";
import { useParams, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { mcpSourcePlace } from "./places";
import { mcpAdminServer } from "./servers/mcp";
import { sourcesServer } from "./servers/sources";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function McpSources({ children }: { children: ReactNode }) {
  const { rest = [] } = useParams<{ rest?: string[] }>(), said = useSearchParams();
  const openId = mcpSourcePlace(rest.map(decodeURIComponent));
  const returned = said.has("refused") ? "refused" : said.has("failed") ? "failed" : null;
  return openId === undefined ? children : <McpSourcesPage server={mcpAdminServer} services={sourcesServer} openId={openId} returned={returned} />;
}
