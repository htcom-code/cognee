/** @jest-environment-options {"url": "https://ui.example.test/dashboard"} */
import { signInServer } from "@/screens/servers/sign-in";
import nextConfig from "../../../../next.config";
import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";

const originalUrl = process.env.NEXT_PUBLIC_LOCAL_API_URL;
beforeEach(() => {
  fetchMock.resetMocks();
  const config = document.createElement("script");
  config.id = "cognee-runtime-config";
  config.type = "application/json";
  config.textContent = JSON.stringify({ backendUrl: "https://runtime.example.test" });
  document.head.appendChild(config);
});
afterEach(() => {
  document.getElementById("cognee-runtime-config")?.remove();
  if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_LOCAL_API_URL;
  else process.env.NEXT_PUBLIC_LOCAL_API_URL = originalUrl;
});

it("sends the entered login credentials to the runtime backend", async () => {
  fetchMock.mockResponse(JSON.stringify({ detail: "LOGIN_BAD_CREDENTIALS" }), { status: 400 });
  expect(await signInServer.signIn("typed@example.test", "typed&password")).toEqual({ ok: false, problem: "wrong" });
  const [url, request] = fetchMock.mock.calls[0];
  expect(url).toBe("https://runtime.example.test/api/v1/auth/login");
  const body = new URLSearchParams(String(request?.body));
  expect(body.get("username")).toBe("typed@example.test");
  expect(body.get("password")).toBe("typed&password");
});

it("does not bake a default URL that defeats browser-host resolution", () => {
  document.getElementById("cognee-runtime-config")?.remove();
  delete process.env.NEXT_PUBLIC_LOCAL_API_URL;
  const bakedUrl = nextConfig.env?.NEXT_PUBLIC_LOCAL_API_URL;
  if (bakedUrl !== undefined) process.env.NEXT_PUBLIC_LOCAL_API_URL = bakedUrl;
  expect(getLocalApiUrl()).toBe("https://ui.example.test:8000");
});
