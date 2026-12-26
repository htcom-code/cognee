"use client";

import { AccountsHistory, AccountsPage } from "@cognee-ui/screens";
import { accountsServer } from "./servers/accounts";

export const AccountsScreen = () => <AccountsPage server={accountsServer} />;
export const AccountsHistoryScreen = () => <AccountsHistory server={accountsServer} />;
