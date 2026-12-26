import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";
import RuntimeConfigScript from "@/modules/config/RuntimeConfigScript";
import ScreensApp from "@/screens/ScreensApp";
import { THEME_SCRIPT } from "@/screens/theme";
import "./screens.css";

// The backend's address is read when a page is asked for, not when the image is built.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cognee",
  description: "Build AI memory with knowledge graphs.",
};

export default async function ScreensLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const messages = (await import(`@cognee-ui/screens/messages/${locale}.json`)).default;
  return (
    // The script sets data-theme before React takes over.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <RuntimeConfigScript />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ScreensApp locale={locale} messages={messages}>{children}</ScreensApp>
      </body>
    </html>
  );
}
