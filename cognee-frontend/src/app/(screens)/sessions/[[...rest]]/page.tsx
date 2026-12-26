import { notFound } from "next/navigation";
import { sessionPlace } from "@/screens/places";

/** The layout shows the screen. Only an address that names nothing is answered here. */
export default async function SessionPage({ params }: { params: Promise<{ rest?: string[] }> }) {
  if (sessionPlace((await params).rest ?? []) === undefined) notFound();
  return null;
}
