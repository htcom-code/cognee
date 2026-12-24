"use client";

import { useEffect, useState } from "react";
import { Button, Text } from "@mantine/core";

import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";

// The reasons the backend puts in ?oidc_error= (OIDCLoginError codes) that the
// user can act on. Any other code gets the general message with the code in it.
const ERROR_MESSAGES: Record<string, string> = {
  login_expired: "This sign-in is no longer valid. Please try again.",
  provider_refused: "The sign-in was cancelled or refused by the identity provider.",
  provider_unavailable: "The identity provider cannot be reached. Please try again later.",
  account_exists: "Another account already uses your email. Sign in with its password, or ask your administrator.",
  account_inactive: "Your account is inactive. Ask your administrator.",
  email_missing: "The identity provider did not share your email. Ask your administrator.",
  email_not_verified: "Please verify your email with the identity provider before signing in.",
};

function describeError(code: string): string {
  return ERROR_MESSAGES[code] ?? `Sign-in failed (${code}). Ask your administrator.`;
}

interface OidcConfig {
  enabled: boolean;
  provider_name: string | null;
}

/**
 * Sign-in through the backend's OpenID Connect provider, shown when it has one.
 *
 * A link and not a request: the whole browser goes to the provider and comes
 * back, to this page with ?oidc_error= when the sign-in failed.
 */
export default function OidcSignIn({ onError }: { onError: (message: string) => void }) {
  const [providerName, setProviderName] = useState<string | null>(null);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("oidc_error");
    if (code) onError(describeError(code));
  }, [onError]);

  useEffect(() => {
    global
      .fetch(`${getLocalApiUrl()}/api/v1/auth/oidc-config`)
      .then((response) => (response.ok ? response.json() : null))
      .then((config: OidcConfig | null) => setProviderName(config?.enabled ? config.provider_name : null))
      // The password form reports an unreachable backend when it is used.
      .catch((err) => console.warn("Failed to read the OIDC configuration:", err));
  }, []);

  if (!providerName) return null;

  return (
    <Button
      component="a"
      href={`${getLocalApiUrl()}/api/v1/auth/oidc-login`}
      h="3rem"
      className="!w-full !rounded-full !bg-transparent !text-[#EDECEA] hover:!bg-white/[0.06] !transition-colors !border !border-white/25"
    >
      <Text size="sm" fw={500}>Sign in with {providerName}</Text>
    </Button>
  );
}
