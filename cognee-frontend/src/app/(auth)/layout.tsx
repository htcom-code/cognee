import type { ReactNode } from "react";
import { IdentityNotExpected } from "@/modules/analytics";
import OlderPages from "@/ui/layout/OlderPages";

// The backend's address is read when a page is asked for, not when the image is built.
export const dynamic = "force-dynamic";
export const metadata = { title: "Cognee", description: "Build AI memory with knowledge graphs." };

// These routes are the signed-out half of the app and mount no IdentifyUser,
// so analytics events here must not wait for one. Sign-in and sign-up are also
// where visitors leave fastest, which is what makes the wait expensive rather
// than merely useless.
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <OlderPages>
      <IdentityNotExpected />
      {children}
    </OlderPages>
  );
}
