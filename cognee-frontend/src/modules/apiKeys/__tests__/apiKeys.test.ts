const mockLocalFetch = jest.fn();
jest.mock("@/modules/instances/localFetch", () => ({ __esModule: true, default: (...args: unknown[]) => mockLocalFetch(...args) }));

import { HttpError } from "@/services/http/errors";
import createApiKey from "../createAPIKey";
import deleteApiKey from "../deleteAPIKey";
import getApiKeys from "../getApiKeys";
import getMyUserId from "../getMyUserId";

const answers = (body: unknown) => mockLocalFetch.mockResolvedValue({ json: async () => body });

beforeEach(() => mockLocalFetch.mockReset());

it("lists the keys the server returns", async () => {
  answers([{ id: "k-1", label: "ab12****", kind: "plugin" }]);

  expect(await getApiKeys()).toEqual([{ id: "k-1", label: "ab12****", kind: "plugin" }]);
  expect(mockLocalFetch).toHaveBeenCalledWith("/v1/auth/api-keys");
});

it("does not turn a refused list into an empty one", async () => {
  mockLocalFetch.mockRejectedValue(new HttpError(403, "Forbidden", "Forbidden"));

  await expect(getApiKeys()).rejects.toThrow("Forbidden");
});

it("creates a key under its name and returns it in full", async () => {
  answers({ id: "k-1", key: "full-key", label: "full-key****" });

  expect(await createApiKey({ name: "laptop" })).toMatchObject({ ok: true, key: { id: "k-1", key: "full-key" } });
  const [url, options] = mockLocalFetch.mock.calls[0];
  expect(url).toBe("/v1/auth/api-keys");
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toEqual({ name: "laptop" });
});

it("returns the server's reason when it creates no key", async () => {
  mockLocalFetch.mockRejectedValue(new HttpError(400, "Bad Request", "You have reached the maximum number of API keys."));

  expect(await createApiKey({ name: "laptop" })).toEqual({
    ok: false, status: 400, error: "You have reached the maximum number of API keys.",
  });
});

it("throws when no answer came, so the page does not blame the server", async () => {
  mockLocalFetch.mockRejectedValue(new Error("No connection to the server."));

  await expect(createApiKey({ name: "laptop" })).rejects.toThrow("No connection");
});

it("revokes a key by its id", async () => {
  mockLocalFetch.mockResolvedValue({});

  await deleteApiKey("k-1");

  expect(mockLocalFetch).toHaveBeenCalledWith("/v1/auth/api-keys/k-1", { method: "DELETE" });
});

it("reads the signed-in person's id", async () => {
  answers({ id: "u-1", email: "person@example.com" });

  expect(await getMyUserId()).toBe("u-1");
  expect(mockLocalFetch).toHaveBeenCalledWith("/v1/users/me");
});
