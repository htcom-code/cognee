import { notFound } from "next/navigation";
import { skillPlace } from "@/screens/places";

/** The layout shows the screen. Only an address that names nothing is answered here. */
export default async function SkillsPage({ params }: { params: Promise<{ rest?: string[] }> }) {
  if (skillPlace((await params).rest ?? []) === undefined) notFound();
  return null;
}
