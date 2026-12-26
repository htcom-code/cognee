"use client";

import { ActivityPage, RecordsPage, type RecordTab } from "@cognee-ui/screens";
import { useContext } from "react";
import { Administers } from "./administers";
import { activityServer, auditServer, logServer } from "./servers/records";

const audit = auditServer(null);

export const RecordsScreen = ({ tab, look }: { tab: RecordTab; look: string }) => <RecordsPage audit={audit} log={logServer} tab={tab} look={look} />;
export const ActivityScreen = () => <ActivityPage server={activityServer} administers={useContext(Administers)} />;
