import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { backupServer, type BackupBody } from "../servers/backup";
import { contactServer } from "../servers/contact";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

function server(answer: unknown) {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    if (answer instanceof Error) throw answer;
    return { status: 200, json: async () => answer } as Response;
  });
}
const refusal = (status: number, code?: string) => new HttpError(status, "", "", code === undefined ? undefined : { code });
const sent = () => {
  const [path, init] = fetchMock.mock.lastCall!;
  return [`${init?.method} ${path}`, init?.body === undefined ? undefined : JSON.parse(String(init.body))];
};

const backup: BackupBody = {
  id: "b1", startedAt: "2026-12-27T02:00:00Z", finishedAt: "2026-12-27T02:01:00Z", by: "ann@example.com", state: "done", problem: null,
  sizeBytes: 10, documents: 2, missingDocuments: 0, things: 3, relations: 4, commit: "ab", push: { state: "failed", at: "2026-12-27T02:02:00Z", problem: "wrong_token" },
};
const all = { backups: [backup, { ...backup, id: "b0", state: "failed", problem: "no_space", push: null }], remote: null, lastPush: backup.push, canKeepToken: true };

it("gives the problems of backups the names of the screen", async () => {
  server(all);
  const answer = await backupServer.load();
  expect(answer).toMatchObject({ ok: true, value: { lastPush: { problem: "wrongToken" }, backups: [{ problem: null, push: { problem: "wrongToken" } }, { problem: "noSpace", push: null }] } });
});

it.each([
  [409, "backup_running", "running"], [409, "dataset_busy", "busy"], [409, "not_supported", "notSupported"],
  [403, undefined, "notAllowed"], [500, undefined, "unknown"],
])("names the refusal of a backup, %d %s", async (status, code, problem) => {
  server(refusal(status, code));
  expect(await backupServer.start()).toEqual({ ok: false, problem });
});

it("leaves out a token that was not entered, so that the server keeps its own", async () => {
  server(all);
  await backupServer.saveRemote("https://git.example.com/backup.git");
  expect(sent()).toEqual(["PUT /v1/backups/settings", { address: "https://git.example.com/backup.git" }]);
  server(refusal(422, "address_refused"));
  expect(await backupServer.saveRemote("http://git.example.com", "t")).toEqual({ ok: false, problem: "addressRefused" });
});

it("reads and saves whom to ask", async () => {
  server({ address: "help@example.com" });
  expect(await contactServer.save("help@example.com")).toEqual({ ok: true, value: { address: "help@example.com" } });
  expect(sent()).toEqual(["PUT /v1/contact", { address: "help@example.com" }]);
  server(refusal(400, "invalid_contact"));
  expect(await contactServer.save("help")).toEqual({ ok: false, problem: "invalid" });
});
