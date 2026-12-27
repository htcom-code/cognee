/** Getting in: with a provider, or with an address and a password. */

export type SignInProblem = "wrong" | "tooMany" | "tooShort" | "linkExpired" | "mailFails" | "notAllowed" | "offline" | "unknown";
export type SignInAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: SignInProblem };

/** Why a provider sent the browser back without letting it in. */
export type ProviderProblem = "refused" | "expired" | "notAllowed" | "notVerified" | "notAMember" | "accountExists" | "accountInactive" | "unavailable" | "unknown";

export interface SignInOptions {
  providers: { id: string; name: string; /** Where the browser goes to start. */ href: string }[];
  /** People may make an account with an address and a password. */
  signUp: boolean;
  /** An administrator lets new accounts in. */
  needsApproval: boolean;
  /** The fewest signs a password may have. */
  passwordLength: number;
  providerProblem: ProviderProblem | null;
}

export interface SignInServer {
  options(): Promise<SignInAnswer<SignInOptions>>;
  /** "wrong" never says which of the two it was. */
  signIn(email: string, password: string): Promise<SignInAnswer<null>>;
  /** Always answers the same, also for an address that has an account: that person gets another mail. */
  signUp(email: string, password: string): Promise<SignInAnswer<null>>;
  /** Sends the mail to confirm the address again. */
  sendAgain(email: string): Promise<SignInAnswer<null>>;
  /** From the link in the mail. The account waits from here on, or can be used. */
  confirm(token: string): Promise<SignInAnswer<"waits" | "ready">>;
  /** Always answers the same, for the same reason as signUp. */
  askReset(email: string): Promise<SignInAnswer<null>>;
  /** Whose password the link changes. */
  resetFor(token: string): Promise<SignInAnswer<{ email: string }>>;
  /** Ends all sessions of the account. The link works once. */
  reset(token: string, password: string): Promise<SignInAnswer<null>>;
}

export interface SignOutServer {
  /** Fails unless the server confirmed that the login has ended. "offline": it did not answer. */
  signOut(): Promise<{ ok: true } | { ok: false; problem: "offline" | "unknown" }>;
}

export interface Profile { email: string; /** Without one the person came with a provider. */ hasPassword: boolean; passwordLength: number }

export interface ProfileServer {
  profile(): Promise<SignInAnswer<Profile>>;
  /** "wrong" is about the current password. Ends the other sessions. */
  changePassword(current: string, next: string): Promise<SignInAnswer<null>>;
}
