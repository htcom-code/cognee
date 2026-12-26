"use client";

import { ErrorPage, NotFoundPage } from "@cognee-ui/screens";

export const MissingScreen = () => <NotFoundPage />;
export const BrokenScreen = ({ reset }: { reset: () => void }) => <ErrorPage onRetry={reset} />;
