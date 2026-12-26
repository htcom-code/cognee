import { notFound } from "next/navigation";
import { ConnectionsScreen } from "@/screens/Connections";

// As CONNECTION_TABS of the screen, which is a module for the browser and has no values on the server.
const TABS = ["mine", "tools", "everybody", "methods"] as const;

export default async function ConnectionsPage({ params }: { params: Promise<{ tab?: string[] }> }) {
  const { tab = ["mine"] } = await params;
  const chosen = TABS.find((one) => one === tab[0]);
  if (!chosen || tab.length > 1) notFound();
  return <ConnectionsScreen tab={chosen} />;
}
