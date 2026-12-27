"use client";

import { BackupPage, ContactPage } from "@cognee-ui/screens";
import { useContext } from "react";
import { ShowContact } from "./administers";
import { backupServer } from "./servers/backup";
import { contactServer } from "./servers/contact";

export const BackupScreen = () => <BackupPage server={backupServer} />;
export const ContactScreen = () => <ContactPage server={contactServer} onSaved={useContext(ShowContact)} />;
