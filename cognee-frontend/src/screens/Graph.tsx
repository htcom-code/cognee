"use client";

import { GraphPage, useApp } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { graphPlace } from "./places";
import { datasetsServer } from "./servers/datasets";
import { graphServer } from "./servers/graph";
import { searchServer } from "./servers/search";
import { shareServer } from "./servers/share";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Graph({ children }: { children: ReactNode }) {
  const { teamId } = useApp(), sharing = useMemo(() => shareServer(teamId ?? ""), [teamId]);
  const { rest = [] } = useParams<{ rest?: string[] }>();
  // The things have a sign in their address that the browser writes in another way.
  const place = graphPlace(rest.map(decodeURIComponent));
  return place ? <GraphPage server={graphServer} datasets={datasetsServer} search={searchServer} sharing={sharing} {...place} /> : children;
}
