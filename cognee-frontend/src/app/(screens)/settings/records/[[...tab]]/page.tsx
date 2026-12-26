import { notFound } from "next/navigation";
import { RecordsScreen } from "@/screens/Records";

// As RECORD_TABS of the screen, which is a module for the browser and has no values on the server.
const TABS = ["log", "keeping"] as const;

export default async function RecordsPage({ params }: { params: Promise<{ tab?: string[] }> }) {
  const { tab: [name, look, ...more] = [] } = await params;
  const tab = name === undefined ? "audit" : TABS.find((one) => one === name);
  // The log of one call: /settings/records/log/<its id>.
  if (!tab || more.length > 0 || (look !== undefined && tab !== "log")) notFound();
  return <RecordsScreen tab={tab} look={look ?? ""} />;
}
