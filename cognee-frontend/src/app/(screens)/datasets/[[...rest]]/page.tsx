import { notFound } from "next/navigation";
import { datasetPlace } from "@/screens/places";

/** The layout shows the screen. Only an address that names nothing is answered here. */
export default async function DatasetsPage({ params }: { params: Promise<{ rest?: string[] }> }) {
  if (!datasetPlace((await params).rest ?? [])) notFound();
  return null;
}
