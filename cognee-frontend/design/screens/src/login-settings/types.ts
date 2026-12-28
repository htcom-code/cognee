/** How people get into this server. For its administrators. */

/** Where a value comes from. A saved one always wins over the environment variable. */
export type Source = "saved" | "environment" | "none";
export interface Sourced<Value> { value: Value; source: Source; /** The variable, for those who set the server up. */ variable: string }

/** `organization`: what was entered is not the name of an organization of GitHub. */
export type LoginProblem = "notAllowed" | "changed" | "lastWay" | "noMail" | "organization" | "offline" | "unknown";
export type LoginAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: LoginProblem };
/** What the provider said to a check. */
export type CheckResult = "works" | "wrongClient" | "wrongSecret" | "wrongAddress" | "noAnswer";

export interface Changed { byEmail: string; at: string }

export interface ProviderSettings {
  id: "google" | "github";
  name: string;
  on: boolean;
  clientId: Sourced<string>;
  /** Never given out. Only whether there is one. */
  secret: { isSet: boolean; source: Source; variable: string };
  /** Only its members get in. Null where the provider has no such thing. */
  organization: Sourced<string> | null;
  /** The page of the provider on which a client is made. */
  consoleHref: string;
  changed: Changed | null;
}

export interface EmailSettings {
  /** People may make an account with an address and a password. */
  signUp: Sourced<boolean>;
  /** Without it no confirmation can be sent, so sign-up cannot be turned on. */
  mailWorks: boolean;
  /** Accounts that sign in with a password. */
  passwordAccounts: number;
  changed: Changed | null;
}

/** What is saved here wins over the environment variables. */
export interface LoginSettings {
  callback: string;
  providers: ProviderSettings[];
  email: EmailSettings;
  /** Addresses, or domains as "@example.com". Empty lets in everybody the provider has verified. */
  allowed: Sourced<string[]>;
  needsApproval: boolean;
}

/** What is left out stays as it is. */
export interface ProviderChange { on?: boolean; clientId?: string; secret?: string; organization?: string }

export interface LoginSettingsServer {
  load(): Promise<LoginAnswer<LoginSettings>>;
  saveProvider(id: ProviderSettings["id"], change: ProviderChange): Promise<LoginAnswer<LoginSettings>>;
  /** Asks the provider with what is written here, and saves nothing. */
  check(id: ProviderSettings["id"], change: ProviderChange): Promise<LoginAnswer<CheckResult>>;
  /** Forgets the saved values, so that the environment variables count again. */
  forgetProvider(id: ProviderSettings["id"]): Promise<LoginAnswer<LoginSettings>>;
  saveSignUp(on: boolean): Promise<LoginAnswer<LoginSettings>>;
  saveAllowed(allowed: string[]): Promise<LoginAnswer<LoginSettings>>;
}
