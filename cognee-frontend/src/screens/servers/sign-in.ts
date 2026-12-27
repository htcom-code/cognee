import type { ProfileServer, ProviderProblem, SignInAnswer, SignInProblem, SignInServer, SignOutServer } from "@cognee-ui/screens";
import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";
import { ask, problemOf, type Asked } from "./ask";
import type { AccountBody } from "./start";

interface OptionsBody { providers: { key: string; name: string }[]; sign_up: boolean; needs_approval: boolean; password_length: number }

const AUTH = "/v1/auth";
const CODES: Record<string, SignInProblem> = {
  wrong: "wrong", too_short: "tooShort", link_expired: "linkExpired", mail_fails: "mailFails", not_allowed: "notAllowed", closed: "notAllowed",
};
/** The reasons that the server puts into `login_error` when a provider sent the browser back. */
const RETURNED: Record<string, ProviderProblem> = {
  provider_refused: "refused", login_expired: "expired", email_not_allowed: "notAllowed", email_not_verified: "notVerified", not_a_member: "notAMember",
  account_exists: "accountExists", account_inactive: "accountInactive", provider_unavailable: "unavailable", provider_error: "unavailable",
};

function read<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): SignInAnswer<Value> {
  if (answer.ok) return { ok: true, value: toValue(answer.body) };
  return { ok: false, problem: (answer.code && CODES[answer.code]) || problemOf(answer.status, {}) };
}
const nothing = () => null;

/** What the sign-in page was opened with. `mcp_login` is there when a tool waits for the person to sign in. */
const asked = (name: "login_error" | "mcp_login") => new URLSearchParams(window.location.search).get(name);

/** Where to go once signed in. The server checks what a tool asked for: whatever stands in it, the browser stays on that route. */
export function afterSignIn(): string | null {
  const tool = asked("mcp_login");
  return tool && `${getLocalApiUrl()}/api${AUTH}/mcp-login?${tool}`;
}

export const signInServer: SignInServer = {
  options: async () => read(await ask<OptionsBody>("GET", `${AUTH}/options`), (body) => {
    const tool = asked("mcp_login"), returned = asked("login_error");
    return {
      providers: body.providers.map(({ key, name }) => ({
        id: key, name, href: `${getLocalApiUrl()}/api${AUTH}/provider-login?${new URLSearchParams({ provider: key, ...(tool && { mcp_login: tool }) })}`,
      })),
      signUp: body.sign_up, needsApproval: body.needs_approval, passwordLength: body.password_length,
      providerProblem: returned ? RETURNED[returned] ?? "unknown" : null,
    };
  }),
  signIn: async (email, password) => {
    const answer = await ask("POST", `${AUTH}/login`, new URLSearchParams({ username: email, password }));
    return answer.ok || answer.status !== 400 ? read(answer, nothing) : { ok: false, problem: "wrong" };
  },
  signUp: async (email, password) => read(await ask("POST", `${AUTH}/sign-up`, { email, password }), nothing),
  sendAgain: async (email) => read(await ask("POST", `${AUTH}/sign-up/again`, { email }), nothing),
  confirm: async (token) => read(await ask<{ ready: boolean }>("POST", `${AUTH}/sign-up/confirm`, { token }), ({ ready }) => (ready ? "ready" : "waits")),
  askReset: async (email) => read(await ask("POST", `${AUTH}/password-link`, { email }), nothing),
  resetFor: async (token) => read(await ask<{ email: string }>("POST", `${AUTH}/password-link/read`, { token }), ({ email }) => ({ email })),
  reset: async (token, password) => read(await ask("PUT", `${AUTH}/password-link`, { token, password }), nothing),
};

export const signOutServer: SignOutServer = {
  // From the browser to the server: the refresh cookie is sent to the login routes only, and only the
  // server can delete it. Without renewing an expired login first, as `ask` would.
  signOut: () => fetch(`${getLocalApiUrl()}/api${AUTH}/logout`, { method: "POST", credentials: "include" }).then(
    ({ ok }) => (ok ? { ok } : { ok, problem: "unknown" }),
    () => ({ ok: false, problem: "offline" }),
  ),
};

export const profileServer: ProfileServer = {
  async profile() {
    const [account, options] = await Promise.all([ask<AccountBody>("GET", "/v1/account"), ask<OptionsBody>("GET", `${AUTH}/options`)]);
    if (!options.ok) return read(options, nothing) as SignInAnswer<never>;
    return read(account, ({ email, has_password }) => ({ email, hasPassword: has_password, passwordLength: options.body.password_length }));
  },
  changePassword: async (currentPassword, password) => read(await ask("PUT", `${AUTH}/password`, { currentPassword, password }), nothing),
};
