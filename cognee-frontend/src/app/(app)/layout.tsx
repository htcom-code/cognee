import { CustomAppShell } from "@/ui/layout";
import AppProvider from "@/modules/tenant/AppProvider";
import { NavbarProvider } from "@/ui/layout/NavbarContext";
import { FilterProvider } from "@/ui/layout/FilterContext";
import MobileMenuButton from "@/ui/layout/MobileMenuButton";
import OlderPages from "@/ui/layout/OlderPages";

// The backend's address is read when a page is asked for, not when the image is built.
export const dynamic = "force-dynamic";
export const metadata = { title: "Cognee", description: "Build AI memory with knowledge graphs." };

export default function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <OlderPages>
      <AppProvider>
        <FilterProvider>
          <NavbarProvider>
            <CustomAppShell>{children}</CustomAppShell>
            <MobileMenuButton />
          </NavbarProvider>
        </FilterProvider>
      </AppProvider>
    </OlderPages>
  );
}
