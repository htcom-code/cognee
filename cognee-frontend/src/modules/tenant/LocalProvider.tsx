"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { withBasePath } from "@/utils/withBasePath";
import { useEffect, useMemo, useState } from "react";
import { NO_TEAM_ID, Tenant } from "./types";
import { TenantContext, localInstance } from "./TenantContext";
import { tokens } from "@/ui/theme/tokens";

import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";
import { isShutOut, toAccount, type Account } from "@/modules/accounts/accounts";
import { getMyTeams } from "@/modules/permissions/teams";
import { UserContext, useUser } from "@/modules/users/UserContext";
import refreshLocalSession from "@/modules/users/refreshLocalSession";
import { errorText } from "@/i18n/errorText";

// Loaded when somebody needs it, which on most servers is nobody.
const AccountGate = dynamic(() => import("@/ui/layout/AccountGate"));

export function LocalProvider({ children }: { children: React.ReactNode }) {
  const tErr = useTranslations("errors");
  const localApiUrl = getLocalApiUrl();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [isOwner, setIsOwner] = useState(false);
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
        const team = me.teamId
          ? (await getMyTeams(localInstance)).find(({ id }) => id === me.teamId)
          : undefined;
        if (cancelled) return;

        // Authenticated — set up the local instance, in the team the account works in.
        // An account in no team works in its own space.
        setIsOwner(team ? team.isOwner : true);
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
  }, [localApiUrl]);

  // useTenant() reads the ownership of the current workspace from the user's list, and no
  // UserProvider fills that list here.
  const userValue = useMemo(() => ({
    ...user,
    availableTenants: tenant
      ? [{ id: tenant.tenant_id, name: tenant.tenant_name, isOwner, ownerHasSubscription: true }]
      : [],
    isLoadingTenants: isInitializing,
  }), [user, tenant, isOwner, isInitializing]);

  if (error && !isInitializing) {
    return (
      <ErrorScreen message={errorText(error, tErr)} />
    );
  }

  return (
    <TenantContext.Provider value={{
      tenant,
      cogniInstance: localInstance,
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
      switchTenant: () => {},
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
