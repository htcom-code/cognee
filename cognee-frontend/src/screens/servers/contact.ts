import type { ContactAnswer, ContactServer } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

function read(answer: Asked<{ address: string | null }>): ContactAnswer {
  return answer.ok ? { ok: true, value: answer.body } : { ok: false, problem: problemOf(answer.status, { 400: "invalid", 403: "notAllowed" }) };
}

export const contactServer: ContactServer = {
  load: async () => read(await ask("GET", "/v1/contact")),
  save: async (address) => read(await ask("PUT", "/v1/contact", { address })),
};
