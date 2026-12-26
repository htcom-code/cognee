import { notFound } from "next/navigation";
import { graphPlace } from "@/screens/places";

/** The layout shows the screen. Only an address that names nothing is answered here. */
export default async function GraphPage({ params }: { params: Promise<{ rest?: string[] }> }) {
  if (!graphPlace((await params).rest ?? [])) notFound();
  return null;
}
