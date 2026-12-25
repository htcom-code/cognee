"use client";

import type { ReactElement, ReactNode } from "react";
import { useAccount } from "@/modules/accounts/useAccount";
import { useMyTeams } from "@/modules/permissions/useMyTeams";
import NavbarNavItem from "./NavbarNavItem";

function icon(shape: ReactNode) {
  return function SettingsIcon({ active }: { active: boolean }): ReactElement {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? "#BC9BFF" : "rgba(255,255,255,0.5)"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {shape}
      </svg>
    );
  };
}

const TeamsIcon = icon(<><circle cx="9" cy="8" r="4" /><path d="M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 4.3a4 4 0 0 1 0 7.4M22 21v-1a6 6 0 0 0-4-5.6" /></>);
const AccountsIcon = icon(<><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>);

/** What there is to manage on a self-hosted server: one's teams and, for its administrators, the accounts. */
export default function SettingsNavItem({ pathname, railed }: { pathname: string; railed: boolean }): ReactElement {
  const { data: teams } = useMyTeams();
  const { data: account } = useAccount();
  const shared = { pathname, railed, isLocked: () => false };
  // Of every team one manages, whichever one works in. The server sends no mail.
  const waiting = (teams ?? []).reduce((sum, team) => sum + (team.waitingRequests ?? 0), 0);
  return (
    <>
      <NavbarNavItem {...shared} item={{ text: "teams", link: "/settings/teams", icon: TeamsIcon, count: waiting }} />
      {account?.approvalRequired && account.isAdministrator && (
        <NavbarNavItem {...shared} item={{ text: "accountSettings", link: "/settings/accounts", icon: AccountsIcon, count: account.waitingAccounts }} />
      )}
    </>
  );
}
