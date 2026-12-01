import { expect, test } from "vite-plus/test";
import { loadCredits } from "../src/auth.ts";
import { UnivibeAuthPlugin } from "../src/plugin.ts";
import type { FetchLike } from "../src/univibe-api.ts";
import { loginWebsite } from "../src/univibe-api.ts";
import type { StoredAuth } from "../src/types.ts";
import { CREDITS } from "./fixtures.ts";

const CLIENT = {
  auth: {
    async set() {
      return undefined;
    },
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

test("website login parses a successful login envelope", async () => {
  const fetchImpl: FetchLike = async (input) => {
    expect(urlOf(input)).toBe("https://www.univibe.cc/api/auth/login");
    return json({
      message: "登录成功",
      user: {
        id: 42,
        name: "User_42",
        nickname: "****0042",
        phone: "13800000000",
        email: null,
      },
      token: "Bearer test-token",
    });
  };
  const result = await loginWebsite("13800000000", "password", fetchImpl);
  expect(result).toEqual({
    token: "test-token",
    user: {
      id: 42,
      name: "User_42",
      nickname: "****0042",
      phone: "13800000000",
      email: null,
    },
  });
});

test("an expired website token logs in once and persists the replacement", async () => {
  const requests: string[] = [];
  const stored: StoredAuth[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = urlOf(input);
    requests.push(url);
    if (url.endsWith("/api/auth/login")) {
      return json({ token: "new-token", user: { id: 42, nickname: "****0042" } });
    }
    if (url.endsWith("/api/credits")) {
      const authorization = new Headers(init?.headers).get("authorization");
      return authorization === "Bearer old" ? json({ message: "登录已失效" }, 401) : json(CREDITS);
    }
    return json({ message: "unexpected request" }, 500);
  };
  const auth: StoredAuth = {
    type: "api",
    key: "sk-test",
    metadata: {
      phone: "13800000000",
      password: "password",
      token: "old",
    },
  };
  const loaded = await loadCredits(auth, {
    fetchImpl,
    client: {
      auth: {
        async set({ body }) {
          stored.push(body as StoredAuth);
        },
      },
    },
  });
  expect(loaded.credits.current_credits).toBe(CREDITS.current_credits);
  expect(loaded.token).toBe("new-token");
  expect(stored).toHaveLength(1);
  expect(stored[0]?.metadata?.token).toBe("new-token");
  expect(requests.filter((url) => url.endsWith("/api/auth/login"))).toHaveLength(1);
});

test("authorize returns the API key so a sign-in keeps a key", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => json({ token: "Bearer t", user: { id: 42 } })) as typeof fetch;
  try {
    const plugin = await UnivibeAuthPlugin({ client: CLIENT });
    const method = plugin.auth.methods[0]!;
    const result = await method.authorize({
      apiKey: "sk-live",
      phone: "13800000000",
      password: "password",
    });
    expect(result.type).toBe("success");
    expect(result).toMatchObject({ key: "sk-live" });
  } finally {
    globalThis.fetch = original;
  }
});

test("authorize fails without an API key", async () => {
  const plugin = await UnivibeAuthPlugin({ client: CLIENT });
  const method = plugin.auth.methods[0]!;
  const result = await method.authorize({ phone: "13800000000", password: "password" });
  expect(result.type).toBe("failed");
});
