export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import selfHostedOnly from "../elements/selfHostedOnly";

export default function Page() {
  selfHostedOnly();
  redirect("/settings/teams");
}
