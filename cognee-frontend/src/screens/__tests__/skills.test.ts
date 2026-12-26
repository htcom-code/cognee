import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { skillPlace } from "../places";
import { skillServer } from "../servers/skills";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

const dataset = (id: string, permissions: string[]) => ({ id, name: `name of ${id}`, owner: "", is_yours: false, permissions, shared: null, document_count: 0, updated_at: "" });
const uploaded = { id: "s1", name: "ship-check", description: "For ships", tags: ["port"], source_dir: "/tmp/cognee-skills-0123456789abcdef/ship-check" };

/** Answers by "METHOD path". A number is a status that fails. */
function server(answers: Record<string, unknown>) {
  const all: Record<string, unknown> = {
    "GET /v1/datasets/overview": { may_create: true, datasets: [dataset("d1", ["read", "write", "delete"]), dataset("d2", ["read"])] },
    "GET d1": [uploaded, { id: "s2", name: "old", is_active: false, source_dir: "/srv/skills/old" }],
    "GET d2": [],
    ...answers,
  };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path, { method = "GET", body } = {}) => {
    const url = new URL(String(path), "http://server"), form = body instanceof FormData ? body : null;
    const key = url.pathname === "/v1/skills/" ? `GET ${url.searchParams.get("dataset_id")}` : `${method} ${url.pathname}${form ? ` ${form.get("datasetId")}` : ""}`;
    const found = all[key];
    if (found === undefined) throw new Error(`not expected: ${key}`);
    if (typeof found === "number") throw new HttpError(found, "", "");
    return { ok: true, status: 200, json: async () => found } as Response;
  });
}

it("lists the skills of all datasets, and names those that did not answer", async () => {
  server({ "GET d2": 409 });
  expect(await skillServer.list()).toEqual({ ok: true, value: {
    skills: [
      { id: "s1", dataset: { id: "d1", name: "name of d1" }, name: "ship-check", note: "For ships", tags: ["port"], active: true, replaceable: true, mayDelete: true },
      expect.objectContaining({ id: "s2", active: false, replaceable: false }),
    ],
    datasets: [{ id: "d1", name: "name of d1", mayAdd: true }, { id: "d2", name: "name of d2", mayAdd: false }],
    unread: ["name of d2"],
  } });
});

it("reads one with all of its text", async () => {
  server({ "GET /v1/skills/s1": { ...uploaded, text: "---\nmine: 1\n---\n\nLook.", procedure: "Look.", maintainer: "Port" } });
  expect(await skillServer.read("d1", "s1")).toMatchObject({ ok: true, value: { text: "---\nmine: 1\n---\n\nLook.", maintainer: { name: "Port", address: null }, version: null } });
  server({ "GET /v1/skills/s1": 404 });
  expect(await skillServer.read("d1", "s1")).toEqual({ ok: false, problem: "gone" });
});

it("tells which datasets a new one did not get into, or why it got into none", async () => {
  const add = (datasetIds: string[]) => skillServer.add({ name: "new", text: "x", datasetIds });
  server({ "POST /v1/remember d1": { status: "completed" }, "POST /v1/remember d2": 403 });
  expect(await add(["d1", "d2"])).toMatchObject({ ok: true, value: { failed: ["name of d2"] } });
  expect(await add(["d2"])).toEqual({ ok: false, problem: "notAllowed" });
});

it("removes one", async () => {
  server({ "DELETE /v1/skills/s1": {}, "GET d1": [] });
  expect(await skillServer.remove("d1", "s1")).toMatchObject({ ok: true, value: { skills: [] } });
});

it("knows the addresses of skills", () => {
  expect(skillPlace([])).toBeNull();
  expect(skillPlace(["d", "s"])).toEqual({ datasetId: "d", skillId: "s" });
  expect([skillPlace(["d"]), skillPlace(["d", "s", "x"])]).toEqual([undefined, undefined]);
});
