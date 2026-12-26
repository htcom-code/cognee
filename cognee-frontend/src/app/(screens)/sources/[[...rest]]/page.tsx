import { notFound } from "next/navigation";
import { sourcePlace } from "@/screens/places";

/** The layout shows the screen. Only an address that names nothing is answered here. */
export default async function SourcesPage({ params }: { params: Promise<{ rest?: string[] }> }) {
  if (sourcePlace((await params).rest ?? []) === undefined) notFound();
  return null;
}
