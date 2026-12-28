import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { teamServer } from "../servers/team";
import { teamSettingsServer } from "../servers/team-settings";
import { teamsServer } from "../servers/teams";
import { placeInOtherTeam } from "../places";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

/** Answer the requests by "METHOD path". A number is a status that fails, null is no connection. */
function answer(answers: Record<string, unknown>) {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path, { method = "GET" } = {}) => {
    const found = answers[`${method} ${String(path)}`];
    if (found === undefined) throw new Error(`not expected: ${method} ${String(path)}`);
    if (found === null) throw new Error("No connection to the server.");
    if (typeof found === "number") throw new HttpError(found, "", "");
    return { json: async () => found } as Response;
  });
}
const sent = (path: string, method: string) => {
  const call = fetchMock.mock.calls.find(([to, init]) => String(to) === path && init?.method === method);
  return call && JSON.parse(String(call[1]?.body));
};

const TEAM = "/v1/permissions/tenants/t1";
const person = { kind: "person", is_owner: false, is_you: false, access: "write" };

it("tells the limits of AI tools and how much waits to who manages the team, and leaves them out for others", async () => {
  const body = { team: { id: "t1", name: "Harbor" }, may_manage: true, may_make_admins: true };
  answer({ [`GET ${TEAM}/members`]: { ...body, waiting_requests: 2, mcp: { enabled: true, default_scope: "read" }, members: [{ ...person, id: "u1", name: "a", mcp_scope: null }, { ...person, id: "u2", name: "b", mcp_scope: "off" }] }, [`GET ${TEAM}/agents`]: [] });
  expect(await teamServer.members("t1")).toMatchObject({ ok: true, value: { waitingRequests: 2, tools: { enabled: true, usual: "read" }, members: [{ toolLimit: null }, { toolLimit: "off" }] } });

  answer({ [`GET ${TEAM}/members`]: { ...body, may_manage: false, waiting_requests: null, mcp: null, members: [{ ...person, id: "u1", name: "a" }] } });
  const plain = await teamServer.members("t1");
  if (!plain.ok) throw new Error("not read");
  expect("tools" in plain.value || "waitingRequests" in plain.value).toBe(false);
  expect(plain.value.members[0].toolLimit).toBeUndefined();
});

it("sets the limit of a member without touching their level", async () => {
  const path = `${TEAM}/users/u2/access`;
  answer({ [`PATCH ${path}`]: {} });
  expect(await teamServer.setToolLimit?.("t1", "u2", null)).toEqual({ ok: true, value: null });
  expect(sent(path, "PATCH")).toEqual({ mcpScope: null });
});

it("sets what AI tools may do in the team", async () => {
  answer({ [`PUT ${TEAM}/mcp`]: {}, "GET /v1/permissions/mcp?tenant_id=t1": { enabled: false, default_scope: "write", scope: "off" } });
  expect(await teamSettingsServer.tools("t1")).toEqual({ ok: true, value: { enabled: false, usual: "write" } });
  expect(await teamSettingsServer.setTools("t1", { enabled: true, usual: "off" })).toEqual({ ok: true, value: { enabled: true, usual: "off" } });
  expect(sent(`${TEAM}/mcp`, "PUT")).toEqual({ enabled: true, defaultScope: "off" });
});

it("chooses models, and says when the server no longer offers one", async () => {
  const models = { analysis: "big", answers: null, choices: [], server: {} };
  answer({ [`PUT ${TEAM}/llm`]: {}, [`GET ${TEAM}/llm`]: models });
  expect(await teamSettingsServer.setModels("t1", { analysis: "big", answers: null })).toEqual({ ok: true, value: models });
  answer({ [`PUT ${TEAM}/llm`]: 400 });
  expect(await teamSettingsServer.setModels("t1", { analysis: "gone", answers: null })).toEqual({ ok: false, problem: "notOffered" });
});

const REQUESTS = "/v1/account/team-requests";
const LIST = {
  "GET /v1/account": { may_create_team: true },
  "GET /v1/permissions/tenants/me": [{ id: "t1", name: "Harbor", owner: "mina@example.com", is_owner: false, access: "admin" }],
  "GET /v1/account/teams": [{ id: "t2", name: "Valley" }],
  [`GET ${REQUESTS}`]: [{ id: "r2", team_id: "t2", state: "waiting" }, { id: "r1", team_id: "t2", state: "withdrawn" }],
};
const all = { teams: [{ id: "t1", name: "Harbor", ownerEmail: "mina@example.com", isOwner: false, level: "admin" }], openTeams: [{ id: "t2", name: "Valley", asked: "waiting" }], mayCreate: true };

it("lists the teams of the person and the ways into another", async () => {
  answer(LIST);
  expect(await teamsServer.list()).toEqual({ ok: true, value: all });
});

it("takes back the request that waits, and only shows the list when the team has answered", async () => {
  answer({ ...LIST, [`DELETE ${REQUESTS}/r2`]: {} });
  expect(await teamsServer.withdraw("t2")).toEqual({ ok: true, value: all });
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  answer({ ...LIST, [`GET ${REQUESTS}`]: [{ id: "r2", team_id: "t2", state: "rejected" }] });
  expect(await teamsServer.withdraw("t2")).toMatchObject({ ok: true, value: { openTeams: [{ asked: "rejected" }] } });
});

it("creates a team and stays in the one the person works in", async () => {
  answer({ ...LIST, "POST /v1/permissions/tenants?tenant_name=New+one&select=false": { tenant_id: "t9" } });
  expect(await teamsServer.create("New one")).toEqual({ ok: true, value: { teamId: "t9", all } });
});

it("removes a member, and asks who takes care of their datasets", async () => {
  const member = `${TEAM}/users/u2`, datasets = [{ id: "d1", name: "harbor" }];
  answer({ [`GET ${member}/datasets`]: datasets, [`DELETE ${member}`]: {}, [`DELETE ${member}?successor_id=u1`]: {} });
  expect(await teamServer.owned("t1", "u2")).toEqual({ ok: true, value: datasets });
  expect(await teamServer.remove("t1", "u2", null)).toEqual({ ok: true, value: null });
  expect(await teamServer.remove("t1", "u2", "u1")).toEqual({ ok: true, value: null });

  // One was made since the screen asked.
  fetchMock.mockImplementation(async () => { throw new HttpError(409, "", "", { code: "successor_needed" }); });
  expect(await teamServer.remove("t1", "u2", null)).toEqual({ ok: false, problem: "ownsDatasets" });
});

test.each([
  ["/team/datasets", "/team/datasets"],
  ["/team", "/team"],
  ["/settings/accounts", "/settings/accounts"],
  ["/datasets/d1/documents/f1", "/datasets"],
  ["/graph/d1~d2/t1", "/graph"],
])("after choosing another team %s goes on at %s", (path, expected) => expect(placeInOtherTeam(path)).toBe(expected));
