"use client";

import { ExtractionPage, MethodsPage, ModelPage } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import { extractionServer, methodsServer } from "./servers/methods";

export const MethodsScreen = () => <MethodsPage server={methodsServer} />;
export const ExtractionScreen = () => <ExtractionPage server={extractionServer} />;

export function ModelScreen() {
  const { id } = useParams<{ id: string }>();
  return <ModelPage server={methodsServer} modelId={decodeURIComponent(id)} />;
}
