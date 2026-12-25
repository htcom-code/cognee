import handleServerErrors from "../handleServerErrors";

jest.mock("next/navigation", () => ({ redirect: jest.fn() }));

const answer = (status: number, body = "") => ({ ok: false, status, statusText: "", text: async () => body }) as Response;

describe("handleServerErrors for a self-hosted server", () => {
  it("takes a 401 for a missing login", async () => {
    // jsdom does not navigate and reports the attempt.
    jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleServerErrors(answer(401), null, false)).rejects.toThrow("Session expired");
  });

  it("passes a 403 on with the reason of the server", async () => {
    await expect(handleServerErrors(answer(403, JSON.stringify({ detail: "read only" })), null, false))
      .rejects.toMatchObject({ status: 403, detail: "read only" });
  });
});
