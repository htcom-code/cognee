import type { NewsServer, Release } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";

export const newsServer: NewsServer = {
  async releases() {
    const answer = await ask<{ running: string; releases: Release[] }>("GET", "/v1/news");
    return answer.ok ? { ok: true, value: answer.body } : { ok: false, problem: problemOf(answer.status, {}) };
  },
};
