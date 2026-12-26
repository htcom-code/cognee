import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { addMembersServer } from "../servers/members";
import { requestsServer } from "../servers/requests";
import { shareServer } from "../servers/share";
import { teamServer } from "../servers/team";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

/** Answer the requests by "METHOD path". A number is a status that fails, null is no connection. */
function answer(answers: Record<string, unknown>) {
  fetchMock.mockImplementation(async (path, { method = "GET" } = {}) => {
    const found = answers[`${method} ${String(path)}`];
    if (found === undefined) throw new Error(`not expected: ${method} ${String(path)}`);
    if (found === null) throw new Error("No connection to the server.");
    if (typeof found === "number") throw new HttpError(found, "", "");
    return { json: async () => found } as Response;
  });
}
const sent = (call = 0) => JSON.parse(String(fetchMock.mock.calls[call][1]?.body));

const SHARING = "/v1/permissions/datasets/d1/sharing";
const MINA = { id: "u1", name: "mina@example.com", kind: "person", created_by: null, reads_only: false };
const sharing = {
  dataset: { id: "d1", name: "harbor-notes" },
  team: { id: "t1", name: "Harbor", member_count: 7, permissions: ["read"], may_share: true },
  grants: [
    { ...MINA, is_owner: true, is_you: true, permissions: ["delete", "read", "share", "write"], still_through: [] },
    { ...MINA, id: "u2", name: "nightly", kind: "agent", created_by: "mina@example.com", is_owner: false, is_you: false, permissions: ["read", "write"], still_through: ["team"] },
  ],
  roles: [{ id: "r1", name: "night-shift", member_count: 4, permissions: ["read"] }],
  candidates: [{ ...MINA, id: "u3", name: "leo@example.com", reads_only: true }],
};

it("reads who has a dataset, and hides no set of permissions behind a level", async () => {
  answer({ [`GET ${SHARING}`]: sharing });
  const loaded = await shareServer("t1").load("d1");
  expect(loaded).toMatchObject({
    ok: true,
    sharing: {
      team: { memberCount: 7, level: "view", mayShare: true },
      grants: [{ level: null, isOwner: true }, { level: "edit", otherWays: ["team"], principal: { kind: "agent", createdBy: "mina@example.com" } }],
      roles: [{ name: "night-shift", memberCount: 4, level: "view" }],
      candidates: [{ id: "u3", readsOnly: true }],
    },
  });
});

it("saves all changes of a share in one request, for the team, a person and a role", async () => {
  answer({ [`PUT ${SHARING}`]: null });
  fetchMock.mockResolvedValueOnce({ json: async () => null } as Response);
  const saved = await shareServer("t1").save("d1", [
    { to: "team", level: "edit" }, { to: "principal", principalId: "u2", level: "editAndDelete" }, { to: "role", roleId: "r1", level: null },
  ]);
  expect(sent()).toEqual({ changes: [
    { principalId: "t1", permissions: ["read", "write"] },
    { principalId: "u2", permissions: ["read", "write", "delete"] },
    { principalId: "r1", permissions: [] },
  ] });
  // They gave up their own right to share, so there is nothing to show.
  expect(saved).toEqual({ ok: true, sharing: null });
});

it.each([[403, "notAllowed"], [404, "gone"], [500, "unknown"], [null, "offline"]])("tells what went wrong: %s is %s", async (status, problem) => {
  answer({ [`GET ${SHARING}`]: status });
  expect(await shareServer("t1").load("d1")).toEqual({ ok: false, problem });
});

it("adds people with their levels and datasets, and names those who were added", async () => {
  answer({ "POST /v1/permissions/tenants/t1/new-members": { members: [{ id: "u1", name: "mina@example.com" }, { id: "u9", name: "ada@example.com" }] } });
  const added = await addMembersServer.add("t1", { members: [{ accountId: "u9", level: "read" }], shares: [{ datasetId: "d1", level: "view" }] });
  expect(sent()).toEqual({ members: [{ userId: "u9", access: "read" }], shares: [{ datasetId: "d1", permissions: ["read"] }] });
  expect(added).toEqual({ ok: true, added: [{ id: "u9", email: "ada@example.com", name: null }] });
});

it.each([[404, "accountGone"], [409, "alreadyMember"], [410, "datasetGone"]])("tells which choice is outdated: %s is %s", async (status, problem) => {
  answer({ "POST /v1/permissions/tenants/t1/new-members": status });
  expect(await addMembersServer.add("t1", { members: [], shares: [] })).toEqual({ ok: false, problem });
});

it("lists the datasets of the team, and offers to share only those one may share", async () => {
  const dataset = { owner: "mina@example.com", is_yours: false, permissions: ["read"], document_count: 1, updated_at: "" };
  answer({ "GET /v1/datasets/overview": { may_create: true, datasets: [
    { ...dataset, id: "d1", name: "a", shared: { team_permissions: ["read", "write"], others: 0 } }, { ...dataset, id: "d2", name: "b", shared: null },
  ] } });
  expect(await teamServer.datasets("t1")).toMatchObject({ ok: true, value: [{ teamLevel: "edit", mayShare: true }, { teamLevel: null, mayShare: false }] });
});

const TEAM = "/v1/permissions/tenants/t1";
const joining = { id: "7", email: "ada@example.com", message: null, created_at: "2026-12-26T10:00:00Z" };
const asking = { id: "7", email: "leo@example.com", current_access: "read", kind: "dataset", access: "read", about: "last year", message: "please", created_at: "2026-12-25T10:00:00Z" };

it("shows requests to join and requests of members in one list, and decides each where it belongs", async () => {
  answer({
    [`GET ${TEAM}/requests`]: { requests: [joining] }, [`GET ${TEAM}/access-requests`]: { requests: [asking], datasets: [{ id: "d1", name: "a" }] },
    [`POST ${TEAM}/requests/7/accept`]: {}, [`POST ${TEAM}/access-requests/7/accept`]: {}, [`POST ${TEAM}/access-requests/7/reject`]: {},
  });
  const open = await requestsServer.open("t1");
  if (!open.ok) throw new Error(open.problem);
  const [first, second] = open.value.requests;
  expect(first).toMatchObject({ person: { email: "leo@example.com" }, wanted: { kind: "dataset", about: "last year", level: "view" }, level: "read" });
  expect(second).toMatchObject({ person: { email: "ada@example.com" }, wanted: { kind: "join" }, level: null });
  expect(first.id).not.toBe(second.id);

  fetchMock.mockClear();
  await requestsServer.accept("t1", first.id, { kind: "dataset", dataset: { id: "d1", name: "a" }, level: "edit" }, "ok");
  expect(fetchMock.mock.calls[0][0]).toBe(`${TEAM}/access-requests/7/accept`);
  expect(sent()).toEqual({ access: "write", datasetId: "d1", reason: "ok" });

  fetchMock.mockClear();
  await requestsServer.accept("t1", second.id, { kind: "level", level: "read" }, null);
  expect(fetchMock.mock.calls[0][0]).toBe(`${TEAM}/requests/7/accept`);
  expect(sent()).toEqual({ access: "read", reason: null });
});

it("asks for a level, and tells a second request from one that was decided", async () => {
  answer({ [`POST ${TEAM}/my-access/requests`]: 409, [`DELETE ${TEAM}/my-access/requests/7`]: 409 });
  expect(await requestsServer.ask("t1", { wanted: { kind: "level", level: "write" }, message: null })).toEqual({ ok: false, problem: "alreadyAsked" });
  expect(sent()).toEqual({ kind: "access", access: "write", message: null });
  expect(await requestsServer.withdraw("t1", "7")).toEqual({ ok: false, problem: "decided" });
});
