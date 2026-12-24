import createDataset from "../createDataset";
import getDatasets from "../getDatasets";
import * as prompts from "@/data/prompts";

// The route has no trailing slash. The API answers one with a redirect to its own path,
// which leaves the application when a proxy serves the API below a prefix.
it("reads and creates datasets at the address of the route", async () => {
  const instance = { name: "test", instanceId: "test", fetch: jest.fn(async () => ({ json: async () => ({}) }) as Response) };

  await getDatasets(instance);
  await createDataset({ name: "notes" }, instance);

  expect(instance.fetch.mock.calls.map(([url]: unknown[]) => url)).toEqual(["/v1/datasets", "/v1/datasets"]);
});

it("shows agents the same address", () => {
  expect(JSON.stringify(Object.values(prompts).map(String))).not.toMatch(/v1\/datasets\/(\?|\\?")/);
});
