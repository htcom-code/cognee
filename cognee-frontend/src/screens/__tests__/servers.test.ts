import en from "@cognee-ui/screens/messages/en.json";
import ko from "@cognee-ui/screens/messages/ko.json";

import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { accountsServer } from "../servers/accounts";
import { connectionsServer, consentServer } from "../servers/connections";
import { loginSettingsServer } from "../servers/login-settings";
import { mailServer } from "../servers/mail";
import { addMembersServer } from "../servers/members";
import mcpTools from "../servers/mcp-tools.json";
import { notifyServer } from "../servers/notifications";
import { activityServer, auditServer, logServer } from "../servers/records";
import { requestsServer } from "../servers/requests";
import { shareServer } from "../servers/share";
import { afterSignIn, profileServer, signInServer } from "../servers/sign-in";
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
    [`GET ${TEAM}/requests`]: { accepts: false, requests: [joining] }, [`GET ${TEAM}/access-requests`]: { requests: [asking], datasets: [{ id: "d1", name: "a" }] },
    [`POST ${TEAM}/requests/7/accept`]: {}, [`POST ${TEAM}/access-requests/7/accept`]: {}, [`POST ${TEAM}/access-requests/7/reject`]: {},
  });
  const open = await requestsServer.open("t1");
  if (!open.ok) throw new Error(open.problem);
  expect(open.value.openToJoin).toBe(false);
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

it("lets people ask to join a team, or not", async () => {
  answer({ [`PUT ${TEAM}/requests`]: { accepts: true } });
  expect(await requestsServer.setOpenToJoin("t1", true)).toEqual({ ok: true, value: true });
  expect(sent()).toEqual({ accepts: true });
  answer({ [`PUT ${TEAM}/requests`]: 403 });
  expect(await requestsServer.setOpenToJoin("t1", true)).toEqual({ ok: false, problem: "notAllowed" });
});

it("asks for a level, and tells a second request from one that was decided", async () => {
  answer({ [`POST ${TEAM}/my-access/requests`]: 409, [`DELETE ${TEAM}/my-access/requests/7`]: 409 });
  expect(await requestsServer.ask("t1", { wanted: { kind: "level", level: "write" }, message: null })).toEqual({ ok: false, problem: "alreadyAsked" });
  expect(sent()).toEqual({ kind: "access", access: "write", message: null });
  expect(await requestsServer.withdraw("t1", "7")).toEqual({ ok: false, problem: "decided" });
});

const account = { email: "ada@example.com", status: "waiting", since: "2026-12-26T10:00:00Z", reason: null, team_id: null, has_asked: false, has_connected: true, is_administrator: false, may_create_team: false };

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

it("asks for the accounts of AI tools only for those who manage the team", async () => {
  const members = (may_manage: boolean) => ({ team: { id: "t1", name: "Harbor" }, may_manage, may_make_admins: false, mcp: null, waiting_requests: null, members: [] });
  answer({ [`GET ${TEAM}/members`]: members(true), [`GET ${TEAM}/agents`]: [{ id: "a1", name: "helper", created_by: "mina@example.com", has_key: false, last_used_at: null }] });
  expect(await teamServer.members("t1")).toMatchObject({ ok: true, value: { agents: [{ id: "a1", name: "helper", createdBy: "mina@example.com", hasKey: false, lastUsedAt: null }] } });
  answer({ [`GET ${TEAM}/members`]: members(false) });
  const seen = await teamServer.members("t1");
  expect(seen.ok && "agents" in seen.value).toBe(false);
});

it("puts the first page together, the newest dataset first", async () => {
  const dataset = { owner: "mina@example.com", is_yours: false, shared: null, document_count: 3 };
  answer({
    "GET /v1/account": { ...account, status: "approved", team_id: "t1" },
    [`GET ${TEAM}/members`]: { team: { id: "t1", name: "Harbor" }, may_manage: false, may_make_admins: false, mcp: null, members: [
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
  const row = { message: null, reason: null, is_administrator: false, teams: [], requested_teams: [{ id: "t1", name: "Harbor", owner: null }] };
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

describe("connections", () => {
  const LIST = "/v1/connections";
  const CLAUDE = {
    id: "c1", name: "Claude Code", tool: "Claude Code", method: "browser", team: { id: "t1", name: "Harbor" }, access: "write", key_start: null, follows_team: false, state: "active",
    issued_at: "2026-12-01T00:00:00Z", expires_at: "2027-03-01T00:00:00Z", last_used_at: null, owner_email: "mina@example.com",
  };
  const asked = { id: "r1", name: "Nightly", method: "key", purpose: "Reports", team: CLAUDE.team, access: "write", days: 90, by_email: "mina@example.com", asked_at: "2026-12-02T00:00:00Z", state: "approved", reason: "Less", given: { access: "read", days: 30 } };
  const all = {
    connections: [CLAUDE], requests: [asked], teams: [{ id: "t1", name: "Harbor", may_write: true, mcp: { enabled: true, scope: "read" } }], address: null, administers: false,
    methods: { browser: { on: true, needs_approval: false }, key: { on: true, needs_approval: true } },
  };

  it("lists connections, requests, teams and the ways to connect", async () => {
    answer({ [`GET ${LIST}`]: all });
    expect(await connectionsServer.list()).toMatchObject({ ok: true, value: {
      connections: [{ id: "c1", keyStart: null, expiresAt: "2027-03-01T00:00:00Z", ownerEmail: "mina@example.com" }],
      requests: [{ byEmail: "mina@example.com", given: { access: "read", days: 30 } }],
      teams: [{ mayWrite: true, tools: { enabled: true, may: "read" } }], methods: { key: { on: true, needsApproval: true } }, address: null,
    } });
  });

  it("gives a new key with the list after it, or none when somebody approves it first", async () => {
    answer({ [`POST ${LIST}/keys`]: { key: null }, [`GET ${LIST}`]: all });
    const terms = { name: "Nightly", purpose: "Reports", teamId: "t1", access: "write" as const, days: null };
    expect(await connectionsServer.askKey(terms)).toMatchObject({ ok: true, value: { key: null, connections: { requests: [{ id: "r1" }] } } });
    expect(sent()).toEqual(terms);
  });

  it.each([
    [new HttpError(400, "", "", { code: "too_wide" }), "tooWide"], [new HttpError(409, "", "", { code: "too_many_keys" }), "tooManyKeys"],
    [403, "methodOff"], [409, "decided"], [404, "gone"], [null, "offline"], [500, "unknown"],
  ])("says why no key came: %p", async (status, problem) => {
    answer({ [`POST ${LIST}/requests/r1/key`]: status });
    expect(await connectionsServer.collect("r1")).toEqual({ ok: false, problem });
  });

  it("names a call by its tool, and a request with a key by what it did", async () => {
    const call = { createdAt: "2026-12-02T00:00:00Z", success: true, datasets: [{ name: "notes" }, { name: null }] };
    answer({ "GET /v1/activity/calls?connection_id=c1": { calls: [{ ...call, tool: "recall", action: "search" }, { ...call, tool: null, action: "search", datasets: [] }] } });
    expect(await connectionsServer.calls("c1")).toMatchObject({ ok: true, value: [{ at: "2026-12-02T00:00:00Z", tool: "recall", dataset: "notes", ok: true }, { tool: "search", dataset: null }] });
  });

  it("describes the tools in both languages", async () => {
    for (const language of ["en", "ko"] as const) {
      const tools = await connectionsServer.tools(language);
      expect(tools.ok && tools.value.every(({ does, inputs }) => does && inputs.every(({ about }) => about))).toBe(true);
    }
  });

  it("takes the browser back to the tool with the answer, but not while the request waits", async () => {
    const leave = jest.fn();
    const consent = consentServer("the-ticket", leave);
    const given = { teamId: "t1", access: "read" as const, days: 30, purpose: null };
    answer({ [`POST ${LIST}/consent/allow`]: { state: "waiting", go_to: null } });
    expect(await consent.allow(given)).toEqual({ ok: true, value: "waiting" });
    expect(leave).not.toHaveBeenCalled();
    answer({ [`POST ${LIST}/consent/allow`]: { state: "answered", go_to: "https://mcp.example/callback?code=c" } });
    expect(await consent.allow(given)).toEqual({ ok: true, value: "connected" });
    expect(sent()).toEqual({ ticket: "the-ticket", ...given });
    answer({ [`POST ${LIST}/consent/refuse`]: { state: "answered", go_to: "https://mcp.example/callback?error=access_denied" } });
    await consent.refuse();
    expect(leave.mock.calls).toEqual([["https://mcp.example/callback?code=c"], ["https://mcp.example/callback?error=access_denied"]]);
    answer({ [`POST ${LIST}/consent`]: 410 });
    expect(await consent.load()).toEqual({ ok: false, problem: "gone" });
  });
});

describe("notifications", () => {
  const post = { tool: "create_issue", fills: { title: { from: "title" as const } } };
  const way = { id: "w1", name: "Desk", address: "https://desk.example/mcp", post, close: null, read: null };
  const settings = {
    mail_works: true, ways: [{ ...way, credential_set: true, ticket_at: "issue.id" }], events: [{ id: "signUp", mail: true, to: ["w1"] }],
    failures: [{ id: "f1", event: "signUp", way: null, at: "2026-12-02T00:00:00Z", tries: 2, problem: "refused", next_at: null }],
  };

  it("reads the settings of the server, or of a team", async () => {
    answer({ "GET /v1/notifications": settings, "PUT /v1/notifications/events/signUp?team_id=t1": settings });
    const value = {
      mailWorks: true, ways: [{ ...way, credentialSet: true, ticketAt: "issue.id" }], events: settings.events,
      failures: [{ id: "f1", event: "signUp", way: null, at: "2026-12-02T00:00:00Z", tries: 2, problem: "refused", nextAt: null }],
    };
    expect(await notifyServer(null).load()).toEqual({ ok: true, value });
    expect(await notifyServer("t1").choose("signUp", true, ["w1"])).toEqual({ ok: true, value });
    expect(sent(1)).toEqual({ mail: true, to: ["w1"] });
  });

  it.each([
    [new HttpError(502, "", "", { code: "address_refused" }), "addressRefused"], [new HttpError(502, "", "", { code: "no_answer" }), "noAnswer"],
    [new HttpError(502, "", "", { code: "wrong_credential" }), "wrongCredential"], [new HttpError(502, "", "", { code: "tool_failed" }), "toolFailed"],
    [403, "notAllowed"], [404, "changed"], [null, "offline"], [502, "unknown"],
  ])("says what is wrong with an MCP server: %p", async (status, problem) => {
    answer({ "POST /v1/notifications/tools": status });
    expect(await notifyServer(null).tools({ address: "https://desk.example/mcp" })).toEqual({ ok: false, problem });
  });

  it("tries to read a ticket with what is not saved yet", async () => {
    answer({ "POST /v1/notifications/read": [{ path: "comments.body", value: "approve" }] });
    const change = { name: "Desk", address: "https://desk.example/mcp", post, ticketAt: "issue.id", close: null, read: null };
    expect(await notifyServer(null).tryRead(change, post, "7")).toEqual({ ok: true, value: [{ path: "comments.body", value: "approve" }] });
    expect(sent()).toEqual({ way: change, read: post, ticket: "7" });
  });
});

describe("mail", () => {
  const same = { host: "smtp.example", port: 587, security: "starttls" as const, account: "cognee" };
  const change = { ...same, from: "cognee@example.com", linkAddress: "https://cognee.example/brain" };

  it("saves, and shows that there is a password", async () => {
    answer({
      "GET /v1/mail": null,
      "PUT /v1/mail": { ...same, sender: change.from, link_address: change.linkAddress, password_set: true, changed: { by_email: "mina@example.com", at: "2026-12-02T00:00:00Z" } },
    });
    expect(await mailServer.save({ ...change, password: "typed" })).toEqual({ ok: true, value: { ...change, passwordSet: true, changed: { byEmail: "mina@example.com", at: "2026-12-02T00:00:00Z" } } });
    expect(sent()).toEqual({ ...same, sender: change.from, linkAddress: change.linkAddress, password: "typed" });
  });

  it.each([["no_answer", "noAnswer"], ["wrong_account", "wrongAccount"], ["no_security", "noSecurity"], ["sender_refused", "senderRefused"]])("says why no mail was sent: %p", async (code, problem) => {
    answer({ "POST /v1/mail/test": new HttpError(502, "", "", { code }) });
    expect(await mailServer.test(change)).toEqual({ ok: false, problem });
  });
});

const OPTIONS = { providers: [{ key: "github", name: "GitHub" }], sign_up: true, needs_approval: true, password_length: 12 };

it("offers the ways in, and goes back to the tool that sent the browser here", async () => {
  window.history.replaceState({}, "", "/sign-in?login_error=email_not_allowed&mcp_login=client_id%3Da%26state%3Db");
  answer({ "GET /v1/auth/options": OPTIONS });
  const loaded = await signInServer.options();
  expect(loaded).toMatchObject({ ok: true, value: { signUp: true, needsApproval: true, passwordLength: 12, providerProblem: "notAllowed" } });
  const [provider] = loaded.ok ? loaded.value.providers : [];
  expect(new URL(provider.href).searchParams.get("mcp_login")).toBe("client_id=a&state=b");
  expect(afterSignIn()).toMatch(/\/api\/v1\/auth\/mcp-login\?client_id=a&state=b$/);

  window.history.replaceState({}, "", "/sign-in");
  expect(await signInServer.options()).toMatchObject({ ok: true, value: { providerProblem: null } });
  expect(afterSignIn()).toBeNull();
});

it("names what is wrong with a sign-up, a link and a password", async () => {
  const refused = (status: number, code: string) => new HttpError(status, "", "", { code });
  answer({
    "POST /v1/auth/login": 400, "POST /v1/auth/sign-up": refused(502, "mail_fails"), "POST /v1/auth/sign-up/confirm": { ready: false },
    "POST /v1/auth/password-link/read": refused(410, "link_expired"), "PUT /v1/auth/password": refused(400, "wrong"),
    "GET /v1/account": { email: "mina@example.com", has_password: false }, "GET /v1/auth/options": OPTIONS,
  });
  expect(await signInServer.signIn("mina@example.com", "a")).toEqual({ ok: false, problem: "wrong" });
  expect(await signInServer.signUp("mina@example.com", "a")).toEqual({ ok: false, problem: "mailFails" });
  expect(await signInServer.confirm("t")).toEqual({ ok: true, value: "waits" });
  expect(await signInServer.resetFor("t")).toEqual({ ok: false, problem: "linkExpired" });
  expect(await profileServer.changePassword("a", "b")).toEqual({ ok: false, problem: "wrong" });
  expect(await profileServer.profile()).toEqual({ ok: true, value: { email: "mina@example.com", hasPassword: false, passwordLength: 12 } });
});

it("reads the login settings, and says why one was not saved", async () => {
  const client = { value: "an-id", source: "saved", variable: "LOGIN_GITHUB_CLIENT_ID" };
  const settings = {
    callback: "https://api.example.com/callback", needs_approval: true, allowed: { value: [], source: "none", variable: "LOGIN_ALLOWED_EMAILS" },
    providers: [{ id: "github", name: "GitHub", on: true, client_id: client, secret: { is_set: true, source: "saved", variable: "S" }, organization: null, console_href: "https://github.com", changed: { by_email: "mina@example.com", at: "2026-12-27T00:00:00Z" } }],
    email: { sign_up: { value: false, source: "none", variable: "V" }, mail_works: true, password_accounts: 2, changed: null },
  };
  const lastWay = new HttpError(409, "", "", { code: "last_way" });
  answer({
    "GET /v1/login-settings": settings, "PUT /v1/login-settings/providers/github": lastWay, "POST /v1/login-settings/providers/github/check": { result: "wrong_secret" },
  });
  expect(await loginSettingsServer.load()).toMatchObject({ ok: true, value: {
    providers: [{ clientId: client, secret: { isSet: true }, changed: { byEmail: "mina@example.com" } }], email: { mailWorks: true, passwordAccounts: 2 },
  } });
  expect(await loginSettingsServer.saveProvider("github", { on: false })).toEqual({ ok: false, problem: "lastWay" });
  expect(await loginSettingsServer.check("github", { secret: "s" })).toEqual({ ok: true, value: "wrongSecret" });
  answer({ "PUT /v1/login-settings/providers/github": new HttpError(409, "", "", { code: "organization" }) });
  expect(await loginSettingsServer.saveProvider("github", { organization: "not one" })).toEqual({ ok: false, problem: "organization" });
});

const RECORDS = "/v1/records";
const CALLS = "/v1/activity/calls";
const asked = () => { const [path] = fetchMock.mock.calls[0]; return Object.fromEntries(new URL(String(path), "http://server").searchParams); };
const answerAll = (body: unknown) => fetchMock.mockResolvedValue({ json: async () => body } as Response);

it("reads the audit record of the server or of one team, and goes on after the last row", async () => {
  answerAll({ rows: [{ id: 7, at: "2026-12-27T01:00:00Z", kind: "share", action: "share_given", actor: "mina@example.com", via: "web", subject: "harbor-notes", team: "Harbor", details: { to: "leo@example.com" } }], hasMore: true });
  expect(await auditServer("t1").rows({ kind: "share", account: "leo", after: "9" })).toMatchObject({ ok: true, value: { hasMore: true, rows: [{ id: "7", details: { to: "leo@example.com" } }] } });
  expect(asked()).toEqual({ team_id: "t1", kind: "share", account: "leo", after: "9" });
  fetchMock.mockClear();
  await auditServer(null).rows({ kind: null, account: "", after: null });
  expect(asked()).toEqual({});
});

it("names a team once in the rows about the team itself", async () => {
  const row = { at: "2026-12-27T01:00:00Z", kind: "team", actor: "mina@example.com", via: "web", team: "Harbor", details: {} };
  answerAll({ rows: [{ ...row, id: 8, action: "team_requests_opened", subject: "Harbor" }, { ...row, id: 7, action: "member_removed", subject: "leo@example.com" }], hasMore: false });
  expect(await auditServer(null).rows({ kind: null, account: "", after: null })).toMatchObject({ value: { rows: [{ subject: "Harbor", team: null }, { subject: "leo@example.com", team: "Harbor" }] } });
});

it("shows calls with the reason they failed, and no dataset without a name", async () => {
  answerAll({ people: null, hasMore: false, calls: [{ id: "c1", createdAt: "2026-12-27T01:00:00Z", userEmail: "mina@example.com", team: null, source: "mcp", action: "recall", datasets: [{ state: "readable", name: "harbor-notes" }, { state: "private", name: null }], target: null, success: false, problem: "modelFailed", durationMs: 12 }] });
  expect(await activityServer.calls({ days: null, source: "mcp", failed: true, personId: "u1", after: "c0" })).toEqual({
    ok: true,
    value: { people: null, hasMore: false, rows: [{ id: "c1", at: "2026-12-27T01:00:00Z", person: "mina@example.com", team: null, source: "mcp", action: "recall", datasets: ["harbor-notes"], target: null, problem: "modelFailed", durationMs: 12 }] },
  });
  expect(asked()).toEqual({ source: "mcp", success: "false", user_id: "u1", after: "c0" });
});

it("reads one day of the log, and every day for the number of a call", async () => {
  answerAll({ rows: [], hasMore: false });
  await logServer.lines({ day: "2026-12-01", level: "warning", text: "model", after: null });
  const { since, until, ...others } = asked();
  expect(others).toEqual({ level: "warning", text: "model" });
  expect([new Date(since), new Date(until)]).toEqual([new Date(2026, 11, 1), new Date(2026, 11, 2)]);
  fetchMock.mockClear();
  await logServer.lines({ day: "2026-12-01", level: "info", text: "0b0f7a0e-2f8a-4f0e-9d57-0d9f6f1f2a11", after: null });
  expect(asked().since).toBe("1970-01-01T00:00:00.000Z");
});

it("says what a shorter time would delete before it is saved", async () => {
  answer({ [`POST ${RECORDS}/keeping/check`]: { calls: 12, log_days: 3 }, [`PUT ${RECORDS}/keeping`]: { log: 30, calls: 0, changed_by: "mina@example.com", changed_at: "2026-12-27T01:00:00Z" }, [`GET ${RECORDS}/keeping`]: 403, [`GET ${CALLS}?`]: null });
  expect(await logServer.wouldDelete({ log: 30, calls: 0 })).toEqual({ ok: true, value: { calls: 12, logDays: 3 } });
  expect(await logServer.keep({ log: 30, calls: 0 })).toEqual({ ok: true, value: { log: 30, calls: 0, changed: { byEmail: "mina@example.com", at: "2026-12-27T01:00:00Z" } } });
  expect(await logServer.keeping()).toEqual({ ok: false, problem: "notAllowed" });
  expect(await activityServer.calls({ days: null, source: null, failed: false, personId: null, after: null })).toEqual({ ok: false, problem: "offline" });
});

it("has a name in the activity record for every MCP tool", () => {
  for (const { calls } of [ko.records, en.records]) {
    expect(mcpTools.map(({ name }) => name).filter((name) => !(name in calls))).toEqual([]);
  }
});
