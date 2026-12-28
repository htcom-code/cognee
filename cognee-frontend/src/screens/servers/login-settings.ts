import type { Changed, CheckResult, LoginAnswer, LoginProblem, LoginSettings, LoginSettingsServer, ProviderSettings, Sourced } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

type ChangedBody = { by_email: Changed["byEmail"]; at: string } | null;
interface SettingsBody {
  callback: string;
  providers: {
    id: ProviderSettings["id"]; name: string; on: boolean; client_id: Sourced<string>; secret: { is_set: boolean } & Omit<ProviderSettings["secret"], "isSet">;
    organization: Sourced<string> | null; console_href: string; changed: ChangedBody;
  }[];
  email: { sign_up: Sourced<boolean>; mail_works: boolean; password_accounts: number; changed: ChangedBody };
  allowed: Sourced<string[]>;
  needs_approval: boolean;
}

const PATH = "/v1/login-settings";
const CODES: Record<string, LoginProblem> = { last_way: "lastWay", no_mail: "noMail", organization: "organization" };
const RESULTS = { works: "works", wrong_client: "wrongClient", wrong_secret: "wrongSecret", wrong_address: "wrongAddress", no_answer: "noAnswer" } as const satisfies Record<string, CheckResult>;

function read<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): LoginAnswer<Value> {
  if (answer.ok) return { ok: true, value: toValue(answer.body) };
  return { ok: false, problem: (answer.code && CODES[answer.code]) || problemOf(answer.status, { 403: "notAllowed" }) };
}
const toChanged = (changed: ChangedBody): Changed | null => changed && { byEmail: changed.by_email, at: changed.at };
const toSettings = ({ callback, providers, email, allowed, needs_approval }: SettingsBody): LoginSettings => ({
  callback, allowed, needsApproval: needs_approval,
  providers: providers.map(({ client_id, secret: { is_set, ...secret }, console_href, changed, ...provider }) => ({
    ...provider, clientId: client_id, secret: { ...secret, isSet: is_set }, consoleHref: console_href, changed: toChanged(changed),
  })),
  email: { signUp: email.sign_up, mailWorks: email.mail_works, passwordAccounts: email.password_accounts, changed: toChanged(email.changed) },
});
const change = async (method: string, path: string, body?: unknown) => read(await ask<SettingsBody>(method, `${PATH}${path}`, body), toSettings);

export const loginSettingsServer: LoginSettingsServer = {
  load: () => change("GET", ""),
  saveProvider: (id, provider) => change("PUT", `/providers/${id}`, provider),
  check: async (id, provider) => read(await ask<{ result: keyof typeof RESULTS }>("POST", `${PATH}/providers/${id}/check`, provider), ({ result }) => RESULTS[result]),
  forgetProvider: (id) => change("DELETE", `/providers/${id}`),
  saveSignUp: (on) => change("PUT", "/sign-up", { on }),
  saveAllowed: (allowed) => change("PUT", "/allowed", { allowed }),
};
