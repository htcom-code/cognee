import { notFound } from "next/navigation";
import Team from "@/screens/Team";

// As TEAM_TABS of the screen, which is a module for the browser and has no values on the server.
const TABS = ["members", "datasets", "requests", "notifications", "record", "settings"] as const;

export default async function TeamPage({ params }: { params: Promise<{ tab?: string[] }> }) {
  const { tab = ["members"] } = await params;
  const chosen = TABS.find((one) => one === tab[0]);
  if (!chosen || tab.length > 1) notFound();
  return <Team tab={chosen} />;
}
