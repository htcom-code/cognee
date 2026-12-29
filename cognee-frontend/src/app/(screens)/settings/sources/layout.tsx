import { Suspense, type ReactNode } from "react";
import McpSources from "@/screens/McpSources";

/** The screen reads how a sign-in ended from the address, which is known only in the browser. */
export default function McpSourcesLayout({ children }: { children: ReactNode }) {
  return <Suspense><McpSources>{children}</McpSources></Suspense>;
}
