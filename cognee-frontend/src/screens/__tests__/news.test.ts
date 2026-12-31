import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { newsServer } from "../servers/news";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

it("reads what is new in the version that runs", async () => {
  const news = { running: "1.6.19-local", releases: [] };
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => news } as Response);
  expect(await newsServer.releases()).toEqual({ ok: true, value: news });
  expect(fetchMock.mock.lastCall![0]).toBe("/v1/news");
  fetchMock.mockRejectedValueOnce(new HttpError(500, "", ""));
  expect(await newsServer.releases()).toEqual({ ok: false, problem: "unknown" });
});
