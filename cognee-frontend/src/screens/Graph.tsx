"use client";

import { GraphPage } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { graphPlace } from "./places";
import { datasetsServer } from "./servers/datasets";
import { graphServer } from "./servers/graph";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Graph({ children }: { children: ReactNode }) {
  const { rest = [] } = useParams<{ rest?: string[] }>();
  // The things have a sign in their address that the browser writes in another way.
  const place = graphPlace(rest.map(decodeURIComponent));
  return place ? <GraphPage server={graphServer} datasets={datasetsServer} {...place} /> : children;
}
