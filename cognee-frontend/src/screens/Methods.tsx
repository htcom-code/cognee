"use client";

import { ExtractionPage, MethodsPage, ModelPage } from "@cognee-ui/screens";
import { extractionServer, methodsServer } from "./servers/methods";

export const MethodsScreen = () => <MethodsPage server={methodsServer} />;
export const ExtractionScreen = () => <ExtractionPage server={extractionServer} />;
export const ModelScreen = ({ modelId }: { modelId: string }) => <ModelPage server={methodsServer} modelId={modelId} />;
