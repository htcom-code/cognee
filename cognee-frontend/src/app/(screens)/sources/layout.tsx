import { Suspense, type ReactNode } from "react";
import Sources from "@/screens/Sources";

/** The screen reads what a service said from the address, which is known only in the browser. */
export default function SourcesLayout({ children }: { children: ReactNode }) {
  return <Suspense><Sources>{children}</Sources></Suspense>;
}
