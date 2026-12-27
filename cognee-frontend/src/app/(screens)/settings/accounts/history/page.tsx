import { redirect } from "next/navigation";

/** The former address of what is in the audit record now. */
export default function AccountsHistory() {
  redirect("/settings/records");
}
