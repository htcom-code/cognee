"use client";

import type { ReactElement, ReactNode } from "react";
import { useAccount } from "@/modules/accounts/useAccount";
import { useTeam } from "@/app/(app)/settings/elements/useTeam";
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

const SlidersIcon = icon(<><line x1="3" y1="7" x2="21" y2="7" /><line x1="3" y1="17" x2="21" y2="17" /><circle cx="9" cy="7" r="2.5" /><circle cx="15" cy="17" r="2.5" /></>);
const TeamIcon = icon(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 21v-4h6v4M9 8h.01M15 8h.01M9 12h.01M15 12h.01" /></>);
const MembersIcon = icon(<><circle cx="9" cy="8" r="4" /><path d="M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 4.3a4 4 0 0 1 0 7.4M22 21v-1a6 6 0 0 0-4-5.6" /></>);
const ModelIcon = icon(<><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /></>);
const AccountsIcon = icon(<><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>);
const PlugIcon = icon(<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5" />);

/** The settings of a self-hosted server. Pages the user may not use are left out; the server refuses them too. */
export default function SettingsNavItem({ pathname, railed }: { pathname: string; railed: boolean }): ReactElement {
  const { can } = useTeam();
  const { data: account } = useAccount();
  const decidesAccounts = account?.approvalRequired === true && account.isAdministrator;
  return (
    <NavbarNavItem
      pathname={pathname}
      railed={railed}
      isLocked={() => false}
      item={{
        text: "settings",
        link: "/settings",
        icon: SlidersIcon,
        // On the closed menu, since the server sends no mail.
        count: (account?.waitingTeamRequests ?? 0) + (decidesAccounts ? account.waitingAccounts : 0),
        children: [
          { text: "teamSettings", link: "/settings/team", icon: TeamIcon },
          ...(can.canManageUsers ? [
            { text: "memberSettings", link: "/settings/members", icon: MembersIcon, count: account?.waitingTeamRequests } as const,
            { text: "llmSettings", link: "/settings/llm", icon: ModelIcon } as const,
          ] : []),
          { text: "mcpSettings", link: "/settings/mcp", icon: PlugIcon },
          ...(decidesAccounts ? [{ text: "accountSettings", link: "/settings/accounts", icon: AccountsIcon, count: account.waitingAccounts } as const] : []),
        ],
      }}
    />
  );
}
