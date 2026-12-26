"use client";

import { AccountsHistory, AccountsPage, SystemAccountsPage } from "@cognee-ui/screens";
import { accountsServer } from "./servers/accounts";
import { systemAccountsServer } from "./servers/system-accounts";

export const AccountsScreen = () => <AccountsPage server={accountsServer} />;
export const AccountsHistoryScreen = () => <AccountsHistory server={accountsServer} />;
export const SystemAccountsScreen = () => <SystemAccountsPage server={systemAccountsServer} />;
