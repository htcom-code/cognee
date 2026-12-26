import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { accountsServer } from "../servers/accounts";
import { addMembersServer } from "../servers/members";
import { requestsServer } from "../servers/requests";
import { shareServer } from "../servers/share";
import { startServer } from "../servers/start";
import { systemAccountsServer } from "../servers/system-accounts";
import { teamServer } from "../servers/team";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

/** Answer the requests by "METHOD path". A number is a status that fails, an HttpError fails as it is, null is no connection. */
function answer(answers: Record<string, unknown>) {
  fetchMock.mockImplementation(async (path, { method = "GET" } = {}) => {
    const found = answers[`${method} ${String(path)}`];
    if (found === undefined) throw new Error(`not expected: ${method} ${String(path)}`);
    if (found === null) throw new Error("No connection to the server.");
    if (found instanceof HttpError) throw found;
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

const account = { email: "ada@example.com", status: "waiting", since: "2026-12-26T10:00:00Z", reason: null, team_id: null, has_asked: false, has_connected: true, is_administrator: false };

it("tells somebody who waits which teams they asked, without asking for teams they cannot see", async () => {
  answer({
    "GET /v1/account": account, "GET /v1/account/teams": [{ id: "t1", name: "Harbor" }, { id: "t2", name: "Valley" }],
    "GET /v1/account/team-requests": [{ team_id: "t1", state: "waiting" }, { team_id: "t1", state: "rejected" }, { team_id: "t2", state: "withdrawn" }],
    "POST /v1/account/team-requests": 409,
  });
  expect(await startServer.standing()).toEqual({ ok: true, value: {
    state: "waiting", askedAt: account.since, reason: null, teams: [], isAdministrator: false,
    openTeams: [{ id: "t1", name: "Harbor", asked: "waiting" }, { id: "t2", name: "Valley", asked: null }],
  } });
  expect(await startServer.askToJoin("t1")).toEqual({ ok: false, problem: "alreadyAsked" });
});

it("puts the first page together, the newest dataset first", async () => {
  const dataset = { owner: "mina@example.com", is_yours: false, shared: null, document_count: 3 };
  answer({
    "GET /v1/account": { ...account, status: "approved", team_id: "t1" },
    [`GET ${TEAM}/members`]: { team: { id: "t1", name: "Harbor" }, may_manage: false, may_make_admins: false, members: [
      { id: "u1", name: "mina@example.com", kind: "person", is_owner: true, is_you: false, access: "admin" },
      { id: "u9", name: "ada@example.com", kind: "person", is_owner: false, is_you: true, access: "write" },
      { id: "s1", name: "nightly", kind: "system", is_owner: false, is_you: false, access: "read" },
    ] },
    "GET /v1/datasets/overview": { may_create: true, datasets: [
      { ...dataset, id: "d1", name: "a", permissions: ["read"], updated_at: "2026-12-01T00:00:00Z" },
      { ...dataset, id: "d2", name: "b", permissions: ["read", "write", "share"], updated_at: "2026-12-02T00:00:00Z" },
    ] },
  });
  expect(await startServer.home("t1")).toMatchObject({ ok: true, value: {
    team: { name: "Harbor", memberCount: 2, ownerEmail: "mina@example.com" }, level: "write",
    datasets: [{ id: "d2", level: "edit" }, { id: "d1", level: "view" }], hasAsked: false, hasConnected: true,
  } });
});

it("approves the account in the state that was on the screen, with its teams", async () => {
  const row = { message: null, reason: null, is_administrator: false, teams: [], requested_teams: [{ id: "t1", name: "Harbor" }] };
  answer({
    "GET /v1/accounts": { accounts: [
      { ...row, id: "a1", email: "a@example.com", status: "inactive", since: null },
      { ...row, id: "a2", email: "b@example.com", status: "waiting", since: "2026-12-26T10:00:00Z" },
      { ...row, id: "a3", email: "c@example.com", status: "waiting", since: "2026-12-25T10:00:00Z" },
      { ...row, id: "a4", email: "d@example.com", status: "approved", since: null },
    ], teams: [{ id: "t1", name: "Harbor", may_make_admins: true }], datasets_without_team: 2 },
    "POST /v1/accounts/a4/approve": {}, "POST /v1/accounts/a2/reject": 409,
  });
  const listed = await accountsServer.list();
  if (!listed.ok) throw new Error(listed.problem);
  expect(listed.value.accounts.map(({ id, state }) => [id, state])).toEqual([["a3", "waiting"], ["a2", "waiting"], ["a1", "blocked"], ["a4", "approved"]]);
  expect(listed.value).toMatchObject({ datasetsWithoutTeam: 2, teams: [{ mayMakeAdmins: true }], accounts: [{ wantedTeamIds: ["t1"] }, {}, {}, {}] });

  fetchMock.mockClear();
  expect((await accountsServer.approve("a4", [{ teamId: "t1", level: "admin" }])).ok).toBe(true);
  expect(sent()).toEqual({ seen: "approved", teams: [{ teamId: "t1", access: "admin" }] });
  expect(await accountsServer.reject("a2", "no")).toEqual({ ok: false, problem: "decided" });
});

it("tells the last administrator apart from a decision that came too late", async () => {
  const last = new HttpError(409, "", "", { detail: "The server needs one.", code: "last_administrator" });
  answer({ "POST /v1/accounts/a1/block": last, "DELETE /v1/accounts/a1/administrator": last, "PUT /v1/accounts/a2/administrator": 404 });
  expect(await accountsServer.block("a1", null)).toEqual({ ok: false, problem: "lastAdministrator" });
  expect(await accountsServer.setAdministrator("a1", false)).toEqual({ ok: false, problem: "lastAdministrator" });
  expect(await accountsServer.setAdministrator("a2", true)).toEqual({ ok: false, problem: "decided" });
});

it("reads the history of accounts from where the list ends", async () => {
  const event = { id: 7, created_at: "2026-12-27T01:00:00Z", action: "account_approved", user_email: "a@example.com", actor_email: null, team: "Harbor", access: "write", reason: null, via: "server" };
  answer({ "GET /v1/accounts/history?limit=50&offset=50": { total: 52, events: [event, { ...event, id: 6, access: "default" }] } });
  expect(await accountsServer.history(50)).toMatchObject({ ok: true, value: { total: 52, events: [{ id: "7", level: "write", at: event.created_at, actorEmail: null }, { id: "6", level: "default" }] } });
});

it("makes the first team of a server, whose name may hold anything", async () => {
  answer({
    "POST /v1/permissions/tenants?tenant_name=Harbor+%26+Sons": { tenant_id: "t1" },
    "GET /v1/account": { ...account, status: "approved", team_id: "t1", is_administrator: true },
    "GET /v1/account/teams": [], "GET /v1/account/team-requests": [], "GET /v1/permissions/tenants/me": [{ id: "t1", name: "Harbor & Sons" }],
  });
  expect(await startServer.createTeam("Harbor & Sons")).toMatchObject({ ok: true, value: { isAdministrator: true, teams: [{ id: "t1", name: "Harbor & Sons" }] } });
});

describe("system accounts", () => {
  const SYSTEM = "/v1/system-accounts";
  const nightly = {
    id: "s1", name: "nightly", status: "blocked", team_id: null, team: null, access: null, api_access: true, renews_keys: false,
    keys: [{ id: "k1", name: null, label: "abcd****", created_at: "2026-12-27T00:00:00Z", last_used_at: null }],
  };
  const LIST = { [`GET ${SYSTEM}`]: { accounts: [nightly], mcp_ready: false }, [`GET ${SYSTEM}/teams`]: [{ id: "t1", name: "Harbor" }] };

  it("lists them, also one that was removed from its team", async () => {
    answer(LIST);
    expect(await systemAccountsServer.list()).toEqual({ ok: true, value: {
      mcpReady: false, teams: [{ id: "t1", name: "Harbor" }],
      accounts: [{
        id: "s1", name: "nightly", isBlocked: true, team: null, access: "read", apiAccess: true, renewsKeys: false,
        keys: [{ id: "k1", name: null, label: "abcd****", createdAt: "2026-12-27T00:00:00Z", lastUsedAt: null }],
      }],
    } });
  });

  it("answers with a new key once, next to the list without it", async () => {
    answer({ ...LIST, [`POST ${SYSTEM}/s1/keys`]: { id: "k2", key: "secret" } });
    const issued = await systemAccountsServer.issueKey("s1", "second");
    expect(issued).toMatchObject({ ok: true, value: { key: "secret", all: { accounts: [{ id: "s1" }] } } });
    expect(sent()).toEqual({ name: "second" });
  });

  it("allows one again that was blocked", async () => {
    answer({ ...LIST, "POST /v1/accounts/s1/approve": {} });
    expect(await systemAccountsServer.setBlocked("s1", false)).toMatchObject({ ok: true });
    expect(sent()).toEqual({ seen: "rejected" });
  });

  it("says what a conflict is about in each request", async () => {
    answer({ [`POST ${SYSTEM}`]: 409, [`PATCH ${SYSTEM}/s1`]: 409, [`DELETE ${SYSTEM}/s1`]: 409, [`POST ${SYSTEM}/s1/keys`]: 409 });
    const problems = [
      await systemAccountsServer.create({ name: "nightly", teamId: "t1", access: "read" }), await systemAccountsServer.change("s1", { access: "write" }),
      await systemAccountsServer.remove("s1"), await systemAccountsServer.issueKey("s1", null),
    ].map((one) => !one.ok && one.problem);
    expect(problems).toEqual(["nameTaken", "changed", "ownsDatasets", "tooManyKeys"]);
  });
});
