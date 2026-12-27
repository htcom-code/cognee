"use client";

import { AskAccess, DatasetsPage, ShareDialog, useApp } from "@cognee-ui/screens";
import { useParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { datasetPlace } from "./places";
import { datasetsPageServer, datasetWorkServer } from "./servers/datasets";
import { canKeep, keptFiles } from "./servers/kept-files";
import { requestsServer } from "./servers/requests";
import { shareServer } from "./servers/share";

/** `children` is the page below, which is the answer for an address that names nothing. */
export default function Datasets({ children }: { children: ReactNode }) {
  const { account, teamId } = useApp();
  const { rest = [] } = useParams<{ rest?: string[] }>();
  const share = useMemo(() => shareServer(teamId ?? ""), [teamId]);
  const { server, work } = useMemo(() => {
    const kept = teamId && canKeep() ? keptFiles(account.email, teamId) : undefined;
    return { server: datasetsPageServer(teamId ?? "", kept), work: datasetWorkServer(kept) };
  }, [account.email, teamId]);
  const place = datasetPlace(rest);
  if (!place || !teamId) return children;
  return (
    <DatasetsPage server={server} work={work} {...place}
      renderShare={(dataset, onClose) => <ShareDialog server={share} dataset={dataset} onClose={onClose} />}
      renderReader={(count) => <AskAccess server={requestsServer} teamId={teamId} count={count} />} />
  );
}
