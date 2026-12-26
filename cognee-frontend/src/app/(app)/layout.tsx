import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactElement, ReactNode } from "react";
import AppProvider from "@/modules/tenant/AppProvider";
import { FilterProvider } from "@/ui/layout/FilterContext";
import OlderPages from "@/ui/layout/OlderPages";

// The backend's address is read when a page is asked for, not when the image is built.
export const dynamic = "force-dynamic";
export const metadata = { title: "Cognee", description: "Build AI memory with knowledge graphs." };

/** Around the search and the settings of a team, until they are screens of the design system too. */
export default async function AppLayout({ children }: { children: ReactNode }): Promise<ReactElement> {
  const t = await getTranslations("notFound");
  return (
    <OlderPages>
      <AppProvider>
        <FilterProvider>
          <div className="flex h-screen flex-col">
            <Link href="/home" className="px-6 py-3 text-sm text-[#BC9BFF]">← {t("home")}</Link>
            <main className="flex min-h-0 flex-1 flex-col overflow-auto">{children}</main>
          </div>
        </FilterProvider>
      </AppProvider>
    </OlderPages>
  );
}
