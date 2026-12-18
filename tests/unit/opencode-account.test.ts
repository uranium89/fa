import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createOpenCodeProvider,
  DEFAULT_OPENCODE_CONSOLE_URL,
  fetchOpenCodeConsoleModelAvailability,
  OPENCODE_GO_PROVIDER_ID,
  OPENCODE_PROVIDER_ID,
  OpenCodeSignedOutError,
  readOpenCodeAccountCredential,
  refreshOpenCodeCredential,
  removeOpenCodeAccountCredentials,
  requestOpenCodeDeviceCode,
  resolveOpenCodeConsoleUrl,
  revokeOpenCodeCredential,
  runOpenCodeDeviceLogin,
  storeOpenCodeAccountCredential,
  type OpenCodeAccountCredential,
} from "../../src/providers/opencode.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function credential(overrides: Partial<OpenCodeAccountCredential> = {}): OpenCodeAccountCredential {
  return {
    type: "oauth",
    access: "acc-1",
    refresh: "ref-1",
    expires: Date.now() + 3_600_000,
    metadata: {
      server: DEFAULT_OPENCODE_CONSOLE_URL,
      accountID: "user-1",
      email: "dev@example.com",
      orgID: "org-1",
      orgName: "Personal",
    },
    ...overrides,
  };
}

describe("OpenCode account auth (Unit + Contract)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function makeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "fa-opencode-"));
    dirs.push(dir);
    return dir;
  }

  it("normalizes the Console URL and defaults to opencode.ai/console", () => {
    expect(resolveOpenCodeConsoleUrl()).toBe(DEFAULT_OPENCODE_CONSOLE_URL);
    expect(resolveOpenCodeConsoleUrl("https://example.test/console/")).toBe("https://example.test/console");
    expect(() => resolveOpenCodeConsoleUrl("ftp://example.test")).toThrow();
  });

  it("requests a device code with the OpenCode CLI client id and org scope", async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`${DEFAULT_OPENCODE_CONSOLE_URL}/auth/device/code`);
      expect(init?.method).toBe("POST");
      const body = JSON.parse(String(init?.body));
      expect(body).toEqual({ client_id: "opencode-cli", supports_org_scope: true });
      return jsonResponse({
        device_code: "dev-1",
        user_code: "ABCD-EFGH",
        verification_uri_complete: "https://opencode.ai/console/device?code=ABCD-EFGH",
        expires_in: 600,
        interval: 5,
      });
    });

    const device = await requestOpenCodeDeviceCode({ fetchFn: fetchSpy as unknown as typeof fetch });
    expect(device).toEqual({
      deviceCode: "dev-1",
      userCode: "ABCD-EFGH",
      verificationUriComplete: "https://opencode.ai/console/device?code=ABCD-EFGH",
      expiresIn: 600,
      intervalSeconds: 5,
    });
  });

  it("resolves root-relative verification_uri_complete against the console origin", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        device_code: "dev-1",
        user_code: "DTMW-PSCH",
        verification_uri: "/console/device",
        verification_uri_complete: "/console/device?user_code=DTMW-PSCH&client_id=opencode-cli",
        expires_in: 600,
        interval: 5,
      }),
    );

    const device = await requestOpenCodeDeviceCode({ fetchFn: fetchMock as unknown as typeof fetch });
    expect(device.verificationUriComplete).toBe(
      "https://opencode.ai/console/device?user_code=DTMW-PSCH&client_id=opencode-cli",
    );
  });

  it("rejects untrusted or malformed device code responses", async () => {
    const badUri = vi.fn(async () =>
      jsonResponse({
        device_code: "dev-1",
        user_code: "ABCD",
        verification_uri_complete: "javascript:alert(1)",
        expires_in: 600,
        interval: 5,
      }),
    );
    await expect(
      requestOpenCodeDeviceCode({ fetchFn: badUri as unknown as typeof fetch }),
    ).rejects.toThrow(/verification/i);

    const protocolRelative = vi.fn(async () =>
      jsonResponse({
        device_code: "dev-1",
        user_code: "ABCD",
        verification_uri_complete: "//evil.example/device?code=ABCD",
        expires_in: 600,
        interval: 5,
      }),
    );
    await expect(
      requestOpenCodeDeviceCode({ fetchFn: protocolRelative as unknown as typeof fetch }),
    ).rejects.toThrow(/Invalid OpenCode device verification URL/);

    const missing = vi.fn(async () => jsonResponse({ device_code: "dev-1" }));
    await expect(
      requestOpenCodeDeviceCode({ fetchFn: missing as unknown as typeof fetch }),
    ).rejects.toThrow();
  });

  it("polls through authorization_pending and slow_down, then enriches user/org metadata", async () => {
    const calls: string[] = [];
    let poll = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/auth/device/code")) {
        return jsonResponse({
          device_code: "dev-1",
          user_code: "ABCD",
          verification_uri_complete: "https://opencode.ai/console/device?code=ABCD",
          expires_in: 600,
          interval: 1,
        });
      }
      if (url.endsWith("/auth/device/token")) {
        poll += 1;
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: "dev-1",
          client_id: "opencode-cli",
        });
        if (poll === 1) return jsonResponse({ error: "authorization_pending" }, 400);
        if (poll === 2) return jsonResponse({ error: "slow_down" }, 400);
        return jsonResponse({ access_token: "acc-new", refresh_token: "ref-new", expires_in: 3600, org_id: "org-2" });
      }
      if (url.endsWith("/api/user")) return jsonResponse({ id: "user-1", email: "dev@example.com" });
      if (url.endsWith("/api/orgs")) {
        return jsonResponse([
          { id: "org-2", name: "Work" },
          { id: "org-1", name: "Personal" },
        ]);
      }
      throw new Error(`unexpected request ${url}`);
    });

    const deviceEvents: unknown[] = [];
    const sleeps: number[] = [];
    const result = await runOpenCodeDeviceLogin({
      fetchFn: fetchMock as unknown as typeof fetch,
      onDeviceCode: (info) => deviceEvents.push(info),
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      nowFn: () => 1_000,
    });

    expect(deviceEvents).toEqual([
      {
        userCode: "ABCD",
        verificationUri: "https://opencode.ai/console/device?code=ABCD",
        intervalSeconds: 1,
        expiresInSeconds: 600,
      },
    ]);
    expect(sleeps).toEqual([1_000, 1_000, 6_000]);
    expect(result.access).toBe("acc-new");
    expect(result.refresh).toBe("ref-new");
    expect(result.expires).toBe(1_000 + 3_600_000);
    expect(result.metadata).toMatchObject({
      server: DEFAULT_OPENCODE_CONSOLE_URL,
      accountID: "user-1",
      email: "dev@example.com",
      orgID: "org-2",
      orgName: "Work",
    });
    expect(calls).toContain(`${DEFAULT_OPENCODE_CONSOLE_URL}/api/user`);
    expect(calls).toContain(`${DEFAULT_OPENCODE_CONSOLE_URL}/api/orgs`);
  });

  it("refreshes a rotating token and preserves metadata", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`${DEFAULT_OPENCODE_CONSOLE_URL}/auth/device/token`);
      expect(JSON.parse(String(init?.body))).toEqual({
        grant_type: "refresh_token",
        refresh_token: "ref-1",
        client_id: "opencode-cli",
      });
      return jsonResponse({ access_token: "acc-2", refresh_token: "ref-2", expires_in: 1800, org_id: "org-1" });
    });

    const refreshed = await refreshOpenCodeCredential(credential(), {
      fetchFn: fetchMock as unknown as typeof fetch,
      nowFn: () => 5_000,
    });
    expect(refreshed).toMatchObject({
      type: "oauth",
      access: "acc-2",
      refresh: "ref-2",
      expires: 5_000 + 1_800_000,
    });
    expect(refreshed.metadata?.email).toBe("dev@example.com");
    expect(refreshed.metadata?.orgName).toBe("Personal");
  });

  it("throws OpenCodeSignedOutError on invalid_grant and revokes refresh tokens as form data", async () => {
    const invalid = vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400));
    await expect(
      refreshOpenCodeCredential(credential(), { fetchFn: invalid as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(OpenCodeSignedOutError);

    const revoke = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`${DEFAULT_OPENCODE_CONSOLE_URL}/auth/oauth/revoke`);
      expect(init?.headers).toMatchObject({ "content-type": "application/x-www-form-urlencoded" });
      expect(String(init?.body)).toContain("token=ref-1");
      expect(String(init?.body)).toContain("token_type_hint=refresh_token");
      expect(String(init?.body)).toContain("client_id=opencode-cli");
      return new Response(null, { status: 200 });
    });
    await revokeOpenCodeCredential(credential(), { fetchFn: revoke as unknown as typeof fetch });
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it("stores credentials under both provider ids with private permissions and removes both", () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    writeFileSync(authPath, JSON.stringify({ fpt: { type: "api_key", key: "fpt-key" } }), { mode: 0o644 });
    chmodSync(authPath, 0o644);

    const cred = credential();
    storeOpenCodeAccountCredential(authPath, cred);
    expect(statSync(authPath).mode & 0o777).toBe(0o600);
    const stored = JSON.parse(readFileSync(authPath, "utf8"));
    expect(stored.fpt).toEqual({ type: "api_key", key: "fpt-key" });
    expect(stored.opencode).toMatchObject({ type: "oauth", access: "acc-1", refresh: "ref-1" });
    expect(stored["opencode-go"]).toMatchObject({ type: "oauth", access: "acc-1", refresh: "ref-1" });
    expect(readOpenCodeAccountCredential(authPath)).toMatchObject({ type: "oauth", access: "acc-1" });

    const removed = removeOpenCodeAccountCredentials(authPath);
    expect(removed?.refresh).toBe("ref-1");
    const after = JSON.parse(readFileSync(authPath, "utf8"));
    expect(after.opencode).toBeUndefined();
    expect(after["opencode-go"]).toBeUndefined();
    expect(after.fpt).toBeDefined();
  });

  it("fetches workspace model availability with bearer and org headers", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`${DEFAULT_OPENCODE_CONSOLE_URL}/api/v1/models`);
      const headers = init?.headers as Record<string, string>;
      expect(headers.authorization).toBe("Bearer acc-1");
      expect(headers["x-org-id"]).toBe("org-1");
      return jsonResponse({
        opencode: { id: "opencode", name: "OpenCode", models: { "claude-fable-5": {}, "claude-opus-4-7": {} } },
        "opencode-go": { id: "opencode-go", name: "Go", models: { "kimi-k3": {} } },
      });
    });

    const availability = await fetchOpenCodeConsoleModelAvailability({
      accessToken: "acc-1",
      orgID: "org-1",
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(availability.opencode?.sort()).toEqual(["claude-fable-5", "claude-opus-4-7"]);
    expect(availability["opencode-go"]).toEqual(["kimi-k3"]);
  });

  it("augments built-in opencode providers with account OAuth and org-scoped request auth", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    storeOpenCodeAccountCredential(authPath, credential());

    const provider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, { agentDir: dir });
    expect(provider.id).toBe("opencode");
    expect(provider.auth.apiKey?.name).toMatch(/OpenCode API key/i);
    expect(provider.auth.oauth?.name).toBe("OpenCode account");
    expect(provider.getModels().some((m) => m.id === "claude-fable-5")).toBe(true);

    const auth = await provider.auth.oauth?.toAuth(credential());
    expect(auth).toEqual({ apiKey: "acc-1", headers: { "x-org-id": "org-1" } });

    const noOrg = await provider.auth.oauth?.toAuth(credential({ metadata: { server: DEFAULT_OPENCODE_CONSOLE_URL } }));
    expect(noOrg).toEqual({ apiKey: "acc-1", headers: undefined });

    const envResolved = await provider.auth.apiKey?.resolve({
      ctx: { env: async (name: string) => (name === "OPENCODE_API_KEY" ? "env-key" : undefined), fileExists: async () => false },
      signal: new AbortController().signal,
    });
    expect(envResolved).toEqual({ auth: { apiKey: "env-key" }, source: "OPENCODE_API_KEY" });

    const sharedResolved = await provider.auth.apiKey?.resolve({
      ctx: { env: async () => undefined, fileExists: async () => false },
      signal: new AbortController().signal,
    });
    expect(sharedResolved).toEqual({
      auth: { apiKey: "acc-1", headers: { "x-org-id": "org-1" } },
      source: "OpenCode account",
    });
  });

  it("registers account OAuth on opencode-go and resolves the shared opencode credential", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    storeOpenCodeAccountCredential(authPath, credential());

    const provider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, { agentDir: dir });
    expect(provider.id).toBe("opencode-go");
    expect(provider.auth.oauth?.name).toBe("OpenCode account");
    const resolved = await provider.auth.apiKey?.resolve({
      ctx: { env: async () => undefined, fileExists: async () => false },
      signal: new AbortController().signal,
    });
    expect(resolved).toMatchObject({ auth: { apiKey: "acc-1", headers: { "x-org-id": "org-1" } } });
  });

  it("reconciles a rotated refresh token from the sibling provider entry", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    const older = credential({ access: "acc-old", refresh: "ref-old", expires: Date.now() + 1_000 });
    const newer = credential({ access: "acc-new", refresh: "ref-new", expires: Date.now() + 3_600_000 });
    writeFileSync(
      authPath,
      JSON.stringify({
        opencode: newer,
        "opencode-go": older,
      }),
    );

    const fetchMock = vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400));
    const provider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const refreshed = await provider.auth.oauth?.refresh(older, new AbortController().signal);
    expect(refreshed).toMatchObject({ type: "oauth", access: "acc-new", refresh: "ref-new" });
  });

  it("filters models from the workspace Console catalog and persists the cache", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    storeOpenCodeAccountCredential(authPath, credential());
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        opencode: { models: { "claude-fable-5": {} } },
        "opencode-go": { models: { "minimax-m3": {} } },
      }),
    );
    const provider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const publish = vi.fn(async () => true);
    await provider.refreshModels?.({
      credential: credential(),
      publish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(provider.getModels().map((m) => m.id)).toEqual(["claude-fable-5"]);
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        persist: expect.objectContaining({
          models: [expect.objectContaining({ id: "claude-fable-5", provider: "opencode" })],
        }),
      }),
    );

    const goProvider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const goPublish = vi.fn(async () => true);
    await goProvider.refreshModels?.({
      credential: credential(),
      publish: goPublish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(goProvider.getModels().map((m) => m.id)).toEqual(["minimax-m3"]);
  });

  it("hides opencode-go models when the workspace has no Go provider and keeps models on network failure", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    storeOpenCodeAccountCredential(authPath, credential());
    const noGo = vi.fn(async () => jsonResponse({ opencode: { models: { "claude-fable-5": {} } } }));
    const goProvider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: noGo as unknown as typeof fetch,
    });
    const publish = vi.fn(async () => true);
    await goProvider.refreshModels?.({
      credential: credential(),
      publish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(goProvider.getModels()).toEqual([]);

    const failing = vi.fn(async () => {
      throw new Error("offline");
    });
    const offlineProvider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: failing as unknown as typeof fetch,
    });
    const before = offlineProvider.getModels().map((m) => m.id);
    const offlinePublish = vi.fn(async () => true);
    await offlineProvider.refreshModels?.({
      credential: credential(),
      publish: offlinePublish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(offlineProvider.getModels().map((m) => m.id)).toEqual(before);
    expect(offlinePublish).not.toHaveBeenCalled();
  });

  it("runs the device flow through provider OAuth login notifications", async () => {
    const dir = makeDir();
    let tokenCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/auth/device/code")) {
        return jsonResponse({
          device_code: "dev-1",
          user_code: "WXYZ",
          verification_uri_complete: "https://opencode.ai/console/device?code=WXYZ",
          expires_in: 600,
          interval: 0,
        });
      }
      if (url.endsWith("/auth/device/token")) {
        tokenCalls += 1;
        if (tokenCalls === 1) return jsonResponse({ error: "authorization_pending" }, 400);
        return jsonResponse({ access_token: "acc", refresh_token: "ref", expires_in: 3600 });
      }
      if (url.endsWith("/api/user")) return jsonResponse({ id: "u", email: "e@example.com" });
      if (url.endsWith("/api/orgs")) return jsonResponse([{ id: "o", name: "Org" }]);
      throw new Error(`unexpected ${url}`);
    });
    const provider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const events: unknown[] = [];
    const credentialResult = await provider.auth.oauth?.login({
      signal: new AbortController().signal,
      prompt: async () => "",
      notify: (event) => {
        events.push(event);
      },
    });
    expect(events).toEqual([
      {
        type: "device_code",
        userCode: "WXYZ",
        verificationUri: "https://opencode.ai/console/device?code=WXYZ",
        intervalSeconds: 0,
        expiresInSeconds: 600,
      },
    ]);
    expect(credentialResult).toMatchObject({ type: "oauth", access: "acc", refresh: "ref" });
  });
});
