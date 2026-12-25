export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import SettingsPage from "./SettingsPage";

export default async function Page() {
  // A self-hosted server has a page for each part of the settings, and the account in a popup.
  if (!isCloudEnvironment()) redirect("/settings/team");
  return <SettingsPage />;
}
