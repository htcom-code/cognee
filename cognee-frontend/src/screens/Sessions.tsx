"use client";

import { SessionsPage } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { sessionPlace } from "./places";
import { conversationServer } from "./servers/sessions";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Sessions({ children }: { children: ReactNode }) {
  const { rest = [] } = useParams<{ rest?: string[] }>(), openId = sessionPlace(rest.map(decodeURIComponent));
  return openId === undefined ? children : <SessionsPage server={conversationServer} openId={openId} />;
}
