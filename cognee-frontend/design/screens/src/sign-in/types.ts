/** Getting in: with a provider, or with an address and a password. */

export type SignInProblem = "wrong" | "tooMany" | "tooShort" | "linkExpired" | "mailFails" | "notAllowed" | "offline" | "unknown";
export type SignInAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: SignInProblem };

/** Why a provider sent the browser back without letting it in. */
export type ProviderProblem = "refused" | "expired" | "notAllowed" | "notVerified" | "notAMember" | "accountExists" | "accountInactive" | "unavailable" | "unknown";

export interface SignInOptions {
  providers: { id: string; name: string; /** Where the browser goes to start. */ href: string }[];
  /** @pending People may make an account with an address and a password. */
  signUp: boolean;
  /** An administrator lets new accounts in. */
  needsApproval: boolean;
  /** @pending The server has no rule for passwords yet. */
  passwordLength: number;
  providerProblem: ProviderProblem | null;
}

export interface SignInServer {
  options(): Promise<SignInAnswer<SignInOptions>>;
  /** "wrong" never says which of the two it was. */
  signIn(email: string, password: string): Promise<SignInAnswer<null>>;
  /** @pending Always answers the same, also for an address that has an account: that person gets another mail. */
  signUp(email: string, password: string): Promise<SignInAnswer<null>>;
  /** @pending Sends the mail to confirm the address again. */
  sendAgain(email: string): Promise<SignInAnswer<null>>;
  /** @pending From the link in the mail. The account waits from here on, or can be used. */
  confirm(token: string): Promise<SignInAnswer<"waits" | "ready">>;
  /** @pending Always answers the same, for the same reason as signUp. */
  askReset(email: string): Promise<SignInAnswer<null>>;
  /** @pending Whose password the link changes. */
  resetFor(token: string): Promise<SignInAnswer<{ email: string }>>;
  /** @pending Ends all sessions of the account. The link works once. */
  reset(token: string, password: string): Promise<SignInAnswer<null>>;
}

export interface Profile { email: string; /** Without one the person came with a provider. */ hasPassword: boolean; passwordLength: number }

export interface ProfileServer {
  profile(): Promise<SignInAnswer<Profile>>;
  /** @pending "wrong" is about the current password. Ends the other sessions. */
  changePassword(current: string, next: string): Promise<SignInAnswer<null>>;
}
