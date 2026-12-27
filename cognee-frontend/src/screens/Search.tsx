"use client";

import { SearchPage } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { sessionPlace } from "./places";
import { datasetsServer } from "./servers/datasets";
import { searchServer } from "./servers/search";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Search({ children }: { children: ReactNode }) {
  const { rest = [] } = useParams<{ rest?: string[] }>();
  // The id of a conversation has signs that the browser writes in another way.
  const talkId = sessionPlace(rest.map(decodeURIComponent));
  return talkId === undefined ? children : <SearchPage server={searchServer} datasets={datasetsServer} talkId={talkId} />;
}
