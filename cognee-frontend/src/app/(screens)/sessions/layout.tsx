import type { ReactNode } from "react";
import Sessions from "@/screens/Sessions";

export default function SessionsLayout({ children }: { children: ReactNode }) {
  return <Sessions>{children}</Sessions>;
}
