"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { withBasePath } from "@/utils/withBasePath";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NO_TEAM_ID, Tenant } from "./types";
import { TenantContext, localInstance } from "./TenantContext";
import { tokens } from "@/ui/theme/tokens";

import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";
import { isShutOut, toAccount, type Account } from "@/modules/accounts/accounts";
import { selectTeam } from "@/modules/permissions/teams";
import { myTeamsQuery } from "@/modules/permissions/useMyTeams";
import { UserContext, useUser } from "@/modules/users/UserContext";
import refreshLocalSession from "@/modules/users/refreshLocalSession";
import { errorText } from "@/i18n/errorText";
import loadPage from "@/utils/loadPage";
import { notifyError } from "@/utils/notifyError";

// Loaded when somebody needs it, which on most servers is nobody.
const AccountGate = dynamic(() => import("@/ui/layout/AccountGate"));

const OWN_SPACE = { id: NO_TEAM_ID, name: "local", isOwner: true, ownerHasSubscription: true };

/** Where to start over in another team: a page about one thing, like a dataset, shows the old team's. */
function pageInAnotherTeam(pathname: string): string {
  return pathname.startsWith("/settings/") ? pathname : `/${pathname.split("/")[1]}`;
}

export function LocalProvider({ children }: { children: React.ReactNode }) {
  const tErr = useTranslations("errors");
  const tTeam = useTranslations("settings.team");
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const localApiUrl = getLocalApiUrl();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  // A server that approves accounts has no space outside of teams.
  const [hasOwnSpace, setHasOwnSpace] = useState(false);
  const [shutOut, setShutOut] = useState<Account | null>(null);
  const user = useUser();
  const [isInitializing, setIsInitializing] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      // Guard: don't check auth if we're already on the login page (avoids redirect loop)
      if (typeof window !== "undefined" && window.location.pathname === withBasePath("/local-login")) {
        setIsInitializing(false);
        return;
      }

      try {
        // Check if we're authenticated with the local backend. An expired login
        // is renewed with the refresh cookie before asking the user to sign in.
        const fetchMe = () => global.fetch(`${localApiUrl}/api/v1/account`, {
          credentials: "include",
        });
        let meResponse = await fetchMe();
        if (meResponse.status === 401 && await refreshLocalSession()) {
          meResponse = await fetchMe();
        }

        if (meResponse.status === 401) {
          // Not authenticated — redirect to local login
          window.location.href = withBasePath("/local-login");
          return;
        }

        if (!meResponse.ok) {
          throw new Error(`Local backend returned ${meResponse.status}: ${meResponse.statusText}`);
        }

        const me = toAccount(await meResponse.json());
        if (isShutOut(me)) {
          if (!cancelled) setShutOut(me);
          return;
        }
        const team = (await queryClient.fetchQuery(myTeamsQuery)).find(({ id }) => id === me.teamId);
        if (cancelled) return;

        // Authenticated — set up the local instance, in the team the account works in.
        // An account in no team works in its own space.
        setHasOwnSpace(!me.approvalRequired);
        setTenant({ tenant_id: team?.id ?? NO_TEAM_ID, tenant_name: team?.name ?? "local" });
      } catch (err) {
        if (cancelled) return;

        // Network error — backend probably not running
        if (err instanceof TypeError) {
          setError("Cannot connect to the Cognee server at " + localApiUrl + ". Is it running?");
        } else {
          const message = err instanceof Error ? err.message : "Failed to connect to local backend";
          setError(message);
        }
      } finally {
        if (!cancelled) {
          setIsInitializing(false);
        }
      }
    }

    init();

    return () => {
      cancelled = true;
    };
  }, [localApiUrl, queryClient]);

  const { data: teams } = useQuery({ ...myTeamsQuery, enabled: tenant !== null });

  // useTenant() reads the ownership of the current workspace from the user's list, and no
  // UserProvider fills that list here.
  const userValue = useMemo(() => ({
    ...user,
    availableTenants: tenant ? [
      ...(teams ?? []).map(({ id, name, isOwner }) => ({ id, name, isOwner, ownerHasSubscription: true })),
      ...(hasOwnSpace || tenant.tenant_id === NO_TEAM_ID ? [OWN_SPACE] : []),
    ] : [],
    isLoadingTenants: isInitializing,
  }), [user, tenant, teams, hasOwnSpace, isInitializing]);

  // What the browser remembers (searches, the graph last opened) is kept by this id, so by team.
  const teamId = tenant?.tenant_id;
  const cogniInstance = useMemo(() => teamId ? { ...localInstance, instanceId: teamId } : null, [teamId]);

  // Everything on screen belongs to the team one works in, so another one starts over.
  const switchTenant = useCallback((teamId: string) => {
    selectTeam(teamId === NO_TEAM_ID ? null : teamId, localInstance).then(
      () => loadPage(pageInAnotherTeam(pathname)),
      (refusal) => notifyError(tTeam("teamUnchanged"), refusal, tErr),
    );
  }, [pathname, tErr, tTeam]);

  if (error && !isInitializing) {
    return (
      <ErrorScreen message={errorText(error, tErr)} />
    );
  }

  return (
    <TenantContext.Provider value={{
      tenant,
      cogniInstance,
      localInstance,
      serviceUrl: localApiUrl,
      apiKey: "",
      isInitializing,
      tenantReady: true,
      podUnreachable: false,
      // Local mode runs a single always-on instance — nothing ever sleeps.
      wakeState: "idle",
      wakeStartedAt: null,
      error,
      statusMessage: null,
      switchTenant,
      planType: null,
      hasAccess: true,
      requestCreateWorkspace: () => {},
      nameModalOpen: false,
      releaseLoader: () => {},
    }}>
      <UserContext.Provider value={userValue}>{shutOut ? <AccountGate account={shutOut} /> : children}</UserContext.Provider>
    </TenantContext.Provider>
  );
}

function ErrorScreen({ message }: { message: string }) {
  const tErr = useTranslations("errors");
  return (
    <div style={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      minHeight: "100vh",
      padding: "2rem",
      textAlign: "center",
    }}>
      <div style={{
        backgroundColor: "#ffffff",
        borderRadius: "0.75rem",
        padding: "2.5rem",
        maxWidth: "28rem",
        width: "100%",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.08)",
      }}>
        <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.25rem", fontWeight: 700, color: tokens.textDark }}>
          {tErr("connection")}
        </h2>
        <p style={{ margin: "0 0 1.5rem", fontSize: "0.875rem", color: tokens.textSecondary }}>
          {message}
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            padding: "0.5rem 1.5rem",
            borderRadius: "0.5rem",
            border: "1px solid #d1d5db",
            backgroundColor: "#ffffff",
            cursor: "pointer",
            fontSize: "0.875rem",
            fontWeight: 500,
          }}
        >
          {tErr("tryAgain")}
        </button>
      </div>
    </div>
  );
}
