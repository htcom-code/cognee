"use client";

import { AskAccess, DatasetsPage, ShareDialog, useApp } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { datasetPlace } from "./places";
import { datasetsServer, datasetWorkServer } from "./servers/datasets";
import { requestsServer } from "./servers/requests";
import { shareServer } from "./servers/share";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Datasets({ children }: { children: ReactNode }) {
  const { teamId } = useApp();
  const { rest = [] } = useParams<{ rest?: string[] }>();
  const share = useMemo(() => shareServer(teamId ?? ""), [teamId]);
  const place = datasetPlace(rest);
  if (!place || !teamId) return children;
  return (
    <DatasetsPage server={datasetsServer} work={datasetWorkServer} {...place}
      renderShare={(dataset, onClose) => <ShareDialog server={share} dataset={dataset} onClose={onClose} />}
      renderReader={(count) => <AskAccess server={requestsServer} teamId={teamId} count={count} />} />
  );
}
