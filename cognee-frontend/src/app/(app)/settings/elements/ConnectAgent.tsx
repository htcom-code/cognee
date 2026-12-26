"use client";

import { useTranslations } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import McpConnect from "./McpConnect";
import { useSignInMcp } from "./useSignInMcp";

/**
 * How to connect an AI agent, the same wherever it is explained: by signing in at the server's
 * MCP address, or on a server without one by the steps given as children.
 */
export default function ConnectAgent({ children }: { children: ReactNode }): ReactElement | null {
  const t = useTranslations("settings.mcp");
  const { mcp, isLoading, isError } = useSignInMcp();
  if (isError) return <p role="alert" style={{ fontSize: 14, color: "rgba(237,236,234,0.6)", margin: 0 }}>{t("failed")}</p>;
  if (isLoading) return null;
  return mcp ? <McpConnect mcp={mcp} /> : <>{children}</>;
}
