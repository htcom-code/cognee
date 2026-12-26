import type { MailAnswer, MailChange, MailProblem, MailServer, MailSettings } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

interface MailBody {
  host: string; port: number; security: MailSettings["security"]; account: string; password_set: boolean;
  sender: string; link_address: string; changed: { by_email: string; at: string } | null;
}

const PATH = "/v1/mail";
const CODES: Record<string, MailProblem> = { no_answer: "noAnswer", wrong_account: "wrongAccount", no_security: "noSecurity", sender_refused: "senderRefused" };

function read<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): MailAnswer<Value> {
  if (answer.ok) return { ok: true, value: toValue(answer.body) };
  return { ok: false, problem: (answer.code && CODES[answer.code]) || problemOf(answer.status, { 403: "notAllowed" }) };
}
const toSettings = ({ host, port, security, account, password_set, sender, link_address, changed }: MailBody): MailSettings => ({
  host, port, security, account, passwordSet: password_set, from: sender, linkAddress: link_address, changed: changed && { byEmail: changed.by_email, at: changed.at },
});
const toBody = ({ from, ...change }: MailChange) => ({ ...change, sender: from });

export const mailServer: MailServer = {
  load: async () => read(await ask<MailBody | null>("GET", PATH), (body) => body && toSettings(body)),
  save: async (change) => read(await ask<MailBody>("PUT", PATH, toBody(change)), toSettings),
  test: async (change) => read(await ask("POST", `${PATH}/test`, toBody(change)), () => null),
};
