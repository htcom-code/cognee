import type { ReactNode } from "react";
import OlderPages from "@/ui/layout/OlderPages";

// The backend's address is read when a page is asked for, not when the image is built.
export const dynamic = "force-dynamic";
export const metadata = { title: "Cognee", description: "Build AI memory with knowledge graphs." };

export default function WaitlistLayout({ children }: { children: ReactNode }) {
  return <OlderPages>{children}</OlderPages>;
}
