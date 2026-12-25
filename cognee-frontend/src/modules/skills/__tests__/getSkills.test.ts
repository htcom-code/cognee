import type { CogneeInstance } from "../../instances/types";
import getSkills from "../getSkills";

function server(total: number) {
  const fetch = jest.fn(async (url: string) => {
    const params = new URLSearchParams(url.split("?")[1]);
    const offset = Number(params.get("offset"));
    const length = Math.max(0, Math.min(Number(params.get("limit")), total - offset));
    const page = Array.from({ length }, (_, i) => ({ id: `s${offset + i}`, name: `skill-${offset + i}` }));
    return { status: 200, json: async () => page };
  });
  return { instance: { fetch } as unknown as CogneeInstance, fetch };
}

it.each([[0, 1], [201, 1], [1000, 2], [2500, 3]])("lists all of %i skills in %i requests", async (total, requests) => {
  const { instance, fetch } = server(total);
  const skills = await getSkills(instance, "d1");
  expect(new Set(skills.map((s) => s.id)).size).toBe(total);
  expect(fetch).toHaveBeenCalledTimes(requests);
});

it("fails when the server does not answer with a list", async () => {
  const instance = { fetch: async () => ({ status: 409, json: async () => ({ error: "no" }) }) } as unknown as CogneeInstance;
  await expect(getSkills(instance, "d1")).rejects.toThrow("HTTP 409");
});
