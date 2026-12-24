"use client";

import { useEffect, useState } from "react";
import { Button, Text } from "@mantine/core";

import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";
import { GithubIcon, GoogleIcon } from "@/ui/icons";
import { getMcpLogin } from "./mcpLogin";

// The reasons the backend puts in ?login_error= (ProviderLoginError codes) that the
// user can act on. Any other code gets the general message with the code in it.
const ERROR_MESSAGES: Record<string, string> = {
  login_expired: "This sign-in is no longer valid. Please try again.",
  provider_refused: "The sign-in was cancelled or refused by the provider.",
  provider_unavailable: "The provider cannot be reached. Please try again later.",
  account_exists: "An account with a password already uses your email. Sign in with the password, or ask your administrator.",
  account_inactive: "Your account is inactive. Ask your administrator.",
  email_not_allowed: "Your email is not on the list of people who may sign in. Ask your administrator.",
  not_a_member: "Your GitHub account is not a member of the organization that may sign in. Accept the invitation if you have one, or ask your administrator.",
  email_not_verified: "Please verify your email with the provider before signing in.",
};

function describeError(code: string): string {
  return ERROR_MESSAGES[code] ?? `Sign-in failed (${code}). Ask your administrator.`;
}

const ICONS: Record<string, typeof GoogleIcon> = { google: GoogleIcon, github: GithubIcon };

interface LoginProvider {
  key: string;
  name: string;
}

/**
 * Sign-in with a Google or GitHub account, for each provider the backend has.
 *
 * Links and not requests: the whole browser goes to the provider and comes
 * back, to this page with ?login_error= when the sign-in failed.
 */
export default function ProviderSignIn({ onError }: { onError: (message: string) => void }) {
  const [providers, setProviders] = useState<LoginProvider[]>([]);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("login_error");
    if (code) onError(describeError(code));
  }, [onError]);

  useEffect(() => {
    global
      .fetch(`${getLocalApiUrl()}/api/v1/auth/providers`)
      .then((response) => (response.ok ? response.json() : []))
      .then(setProviders)
      // The password form reports an unreachable backend when it is used.
      .catch((err) => console.warn("Failed to read the login providers:", err));
  }, []);

  return providers.map(({ key, name }) => {
    const Icon = ICONS[key];
    const mcpLogin = getMcpLogin();
    const query = new URLSearchParams({ provider: key, ...(mcpLogin && { mcp_login: mcpLogin }) });
    return (
      <Button
        key={key}
        component="a"
        leftSection={Icon && <Icon width={18} height={18} />}
        href={`${getLocalApiUrl()}/api/v1/auth/provider-login?${query}`}
        h="3rem"
        className="!w-full !rounded-full !bg-transparent !text-[#EDECEA] hover:!bg-white/[0.06] !transition-colors !border !border-white/25"
      >
        <Text size="sm" fw={500}>Sign in with {name}</Text>
      </Button>
    );
  });
}
