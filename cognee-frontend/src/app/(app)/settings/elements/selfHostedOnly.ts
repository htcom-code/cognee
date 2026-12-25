import { redirect } from "next/navigation";
import isCloudEnvironment from "@/utils/isCloudEnvironment";

/** The settings menu is the self-hosted server's. Cognee Cloud has one settings page. */
export default function selfHostedOnly(): void {
  if (isCloudEnvironment()) redirect("/settings");
}
