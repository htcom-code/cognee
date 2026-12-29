import { notFound } from "next/navigation";
import { mcpSourcePlace } from "@/screens/places";

/** The layout shows the screen. Only an address that names nothing is answered here. */
export default async function McpSourcePage({ params }: { params: Promise<{ rest?: string[] }> }) {
  if (mcpSourcePlace((await params).rest ?? []) === undefined) notFound();
  return null;
}
