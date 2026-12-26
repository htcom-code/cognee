import { Geist, Geist_Mono } from "next/font/google";
import "@/app/globals.css";
import "tailwindcss";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { mantineHtmlProps, MantineProvider } from "@mantine/core";
import theme from "@/ui/theme/theme";
import { Notifications } from "@mantine/notifications";
import { OsPreferenceProvider } from "@/ui/layout/OsPreferenceContext";
import QueryProvider from "@/modules/query/QueryProvider";
import RuntimeConfigScript from "@/modules/config/RuntimeConfigScript";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** The document around the pages that are not among the screens of the design system yet. */
export default async function OlderPages({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang={await getLocale()} className="h-full" style={{ backgroundColor: "#111111" }} {...mantineHtmlProps}>
      <head>
        <RuntimeConfigScript />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased h-full`}
      >
        <NextIntlClientProvider>
          <QueryProvider>
            <MantineProvider theme={theme}>
              <Notifications position="top-right" zIndex={10001} />
              <OsPreferenceProvider>
                {children}
              </OsPreferenceProvider>
            </MantineProvider>
          </QueryProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
