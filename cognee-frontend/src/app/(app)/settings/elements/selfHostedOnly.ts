import { redirect } from "next/navigation";
import isCloudEnvironment from "@/utils/isCloudEnvironment";

/** The pages of teams and accounts are the self-hosted server's. Cognee Cloud has one settings page. */
export default function selfHostedOnly(): void {
  if (isCloudEnvironment()) redirect("/settings");
}
