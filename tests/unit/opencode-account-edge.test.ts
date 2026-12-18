import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  pickOpenCodeDefaultModel,
  readOpenCodeAccountCredential,
  readOpenCodeStoredCredential,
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

function deviceCodeBody(overrides: Record<string, unknown> = {}) {
  return {
    device_code: "dev-1",
    user_code: "ABCD",
    verification_uri_complete: "https://opencode.ai/console/device?code=ABCD",
    expires_in: 600,
    interval: 0,
    ...overrides,
  };
}

function sequenceFetch(handlers: Record<string, (init?: RequestInit) => Response | Promise<Response>>) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const match = Object.keys(handlers).find((key) => url.endsWith(key));
    if (!match) throw new Error(`unexpected request ${url}`);
    return handlers[match]!(init);
  });
}

describe("OpenCode account auth edge cases (Unit + Contract)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    delete process.env.PI_CODING_AGENT_DIR;
    delete process.env.FA_CODING_AGENT_DIR;
  });

  function makeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "fa-opencode-edge-"));
    dirs.push(dir);
    return dir;
  }

  it("validates URLs, device responses, token responses, and HTTP failures", async () => {
    expect(() => resolveOpenCodeConsoleUrl("not a url")).toThrow(/Invalid OpenCode Console URL/);

    const failing = vi.fn(async () => new Response("nope", { status: 503 }));
    await expect(requestOpenCodeDeviceCode({ fetchFn: failing as unknown as typeof fetch })).rejects.toThrow(
      /HTTP 503/,
    );

    const nonJson = vi.fn(async () => new Response("not-json", { status: 200 }));
    await expect(requestOpenCodeDeviceCode({ fetchFn: nonJson as unknown as typeof fetch })).rejects.toThrow(
      /Invalid OpenCode device authorization response/,
    );

    const base = { deviceCode: "dev-1", userCode: "ABCD" };
    for (const [overrides, pattern] of [
      [{ verification_uri_complete: undefined }, /verification_uri_complete/],
      [{ verification_uri_complete: "not a url" }, /Invalid OpenCode device verification URL/],
      [{ expires_in: 0 }, /expires_in/],
    ] as const) {
      const fetchMock = vi.fn(async () => jsonResponse(deviceCodeBody(overrides)));
      await expect(
        requestOpenCodeDeviceCode({ fetchFn: fetchMock as unknown as typeof fetch }),
      ).rejects.toThrow(pattern);
    }
    expect(base.deviceCode).toBe("dev-1");

    const valid = await requestOpenCodeDeviceCode({
      fetchFn: vi.fn(async () => jsonResponse(deviceCodeBody({ interval: undefined }))) as unknown as typeof fetch,
    });
    expect(valid.intervalSeconds).toBe(5);

    const refreshServerError = vi.fn(async () => jsonResponse({ error: "server_error" }, 400));
    await expect(
      refreshOpenCodeCredential(credential(), { fetchFn: refreshServerError as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 400/);

    const refresh500 = vi.fn(async () => jsonResponse({}, 500));
    await expect(
      refreshOpenCodeCredential(credential(), { fetchFn: refresh500 as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 500/);

    const refreshBadPayload = vi.fn(async () => jsonResponse({ access_token: "a" }));
    await expect(
      refreshOpenCodeCredential(credential(), { fetchFn: refreshBadPayload as unknown as typeof fetch }),
    ).rejects.toThrow(/missing field/);

    const refreshBadExpiry = vi.fn(async () =>
      jsonResponse({ access_token: "a", refresh_token: "r", expires_in: 0 }),
    );
    await expect(
      refreshOpenCodeCredential(credential(), { fetchFn: refreshBadExpiry as unknown as typeof fetch }),
    ).rejects.toThrow(/expires_in/);

    const revoke500 = vi.fn(async () => jsonResponse({}, 500));
    await expect(
      revokeOpenCodeCredential(credential(), { fetchFn: revoke500 as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 500/);

    await expect(
      fetchOpenCodeConsoleModelAvailability({
        accessToken: "a",
        fetchFn: vi.fn(async () => jsonResponse({}, 500)) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/HTTP 500/);

    await expect(
      fetchOpenCodeConsoleModelAvailability({
        accessToken: "a",
        fetchFn: vi.fn(async () => new Response("bad")) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/Invalid OpenCode model list response/);

    const availability = await fetchOpenCodeConsoleModelAvailability({
      accessToken: "a",
      fetchFn: vi.fn(async () =>
        jsonResponse({
          bad: "not-record",
          alsoBad: { models: "nope" },
          good: { models: { "model-a": {} } },
        }),
      ) as unknown as typeof fetch,
    });
    expect(availability).toEqual({ good: ["model-a"] });
  });

  it("handles identity enrichment failures and organization selection edge cases", async () => {
    const run = (tokenOverrides: Record<string, unknown>, identityHandlers: Record<string, () => Response>) => {
      let tokenCalls = 0;
      const fetchMock = sequenceFetch({
        "/auth/device/code": () => jsonResponse(deviceCodeBody()),
        "/auth/device/token": () => {
          tokenCalls += 1;
          expect(tokenCalls).toBe(1);
          return jsonResponse({ access_token: "acc", refresh_token: "ref", expires_in: 3600, ...tokenOverrides });
        },
        ...identityHandlers,
      });
      return runOpenCodeDeviceLogin({
        fetchFn: fetchMock as unknown as typeof fetch,
        sleepFn: async () => {},
      });
    };

    await expect(run({}, { "/api/user": () => jsonResponse({}, 500), "/api/orgs": () => jsonResponse([]) })).rejects.toThrow(
      /user request failed/,
    );
    await expect(run({}, { "/api/user": () => jsonResponse({ id: "u", email: "e" }), "/api/orgs": () => jsonResponse({}, 500) })).rejects.toThrow(
      /organizations request failed/,
    );
    await expect(run({}, { "/api/user": () => jsonResponse([]), "/api/orgs": () => jsonResponse([]) })).rejects.toThrow(
      /Invalid OpenCode user response/,
    );
    await expect(run({}, { "/api/user": () => jsonResponse({ id: "u", email: "e" }), "/api/orgs": () => jsonResponse({}) })).rejects.toThrow(
      /Invalid OpenCode organizations response/,
    );
    await expect(
      run(
        { org_id: "missing" },
        { "/api/user": () => jsonResponse({ id: "u", email: "e" }), "/api/orgs": () => jsonResponse([{ id: "o", name: "Org" }]) },
      ),
    ).rejects.toThrow(/organization not found/);

    const sorted = await run(
      { org_id: null },
      {
        "/api/user": () => jsonResponse({ id: "u", email: "e" }),
        "/api/orgs": () =>
          jsonResponse([
            null,
            { id: "", name: "Empty id" },
            { id: "o1", name: "" },
            { id: "o3", name: "Zeta" },
            { id: "o2", name: "Alpha" },
          ]),
      },
    );
    expect(sorted.metadata).toMatchObject({ orgID: "o2", orgName: "Alpha" });
  });

  it("reports device flow denial, expiry, unknown errors, timeouts, and cancellation", async () => {
    const makeLogin = (tokenResponse: () => Response, nowFn?: () => number, signal?: AbortSignal) =>
      runOpenCodeDeviceLogin({
        fetchFn: sequenceFetch({
          "/auth/device/code": () => jsonResponse(deviceCodeBody({ expires_in: 5 })),
          "/auth/device/token": tokenResponse,
          "/api/user": () => jsonResponse({ id: "u", email: "e" }),
          "/api/orgs": () => jsonResponse([{ id: "o", name: "Org" }]),
        }) as unknown as typeof fetch,
        sleepFn: async () => {},
        nowFn,
        signal,
      });

    await expect(makeLogin(() => jsonResponse({ error: "expired_token" }, 400))).rejects.toThrow(/expired/);
    await expect(makeLogin(() => jsonResponse({ error: "access_denied" }, 400))).rejects.toThrow(/denied/);
    await expect(makeLogin(() => jsonResponse({ error: "server_error" }, 400))).rejects.toThrow(/server_error/);
    const times = [0, 0, 10_000];
    let idx = 0;
    await expect(
      makeLogin(() => jsonResponse({ error: "authorization_pending" }, 400), () => times[Math.min(idx++, times.length - 1)]!),
    ).rejects.toThrow(/timed out/);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(makeLogin(() => jsonResponse({}, 200), undefined, preAborted.signal)).rejects.toThrow(
      /cancelled|aborted/,
    );

    const abortDuring = new AbortController();
    const slowLogin = runOpenCodeDeviceLogin({
      fetchFn: sequenceFetch({
        "/auth/device/code": () => jsonResponse(deviceCodeBody({ interval: 0.01, expires_in: 5 })),
        "/auth/device/token": () => jsonResponse({ error: "authorization_pending" }, 400),
      }) as unknown as typeof fetch,
      signal: abortDuring.signal,
    });
    setTimeout(() => abortDuring.abort(), 5);
    await expect(slowLogin).rejects.toThrow(/cancelled/);
  });

  it("rejects malformed stored credentials and handles missing or malformed auth files", () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    writeFileSync(authPath, "{not json");
    expect(readOpenCodeAccountCredential(authPath)).toBeUndefined();
    expect(readOpenCodeStoredCredential(authPath)).toBeUndefined();

    writeFileSync(
      authPath,
      JSON.stringify({
        opencode: { type: "oauth", access: 1, refresh: "r", expires: 1 },
        "opencode-go": { type: "oauth", access: "a", refresh: "r", expires: "soon", metadata: {} },
      }),
    );
    expect(readOpenCodeAccountCredential(authPath)).toBeUndefined();
    expect(readOpenCodeStoredCredential(authPath)).toBeUndefined();
    expect(removeOpenCodeAccountCredentials(authPath)).toBeUndefined();
    expect(JSON.parse(readFileSync(authPath, "utf8"))).toEqual({});

    writeFileSync(authPath, JSON.stringify({ opencode: { type: "oauth", access: "a", refresh: "r", expires: 1, metadata: "bad" } }));
    expect(readOpenCodeAccountCredential(authPath)).toBeUndefined();

    writeFileSync(authPath, JSON.stringify({ "opencode-go": { type: "api_key", key: "k" } }));
    expect(readOpenCodeStoredCredential(authPath)).toMatchObject({
      providerId: "opencode-go",
      credential: { type: "api_key", key: "k" },
    });
    expect(readOpenCodeAccountCredential(authPath)).toBeUndefined();
  });

  it("supports API-key auth login, stored keys, shared keys, and shared expired credential refresh paths", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    const provider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, { agentDir: dir });

    const loginResult = await provider.auth.apiKey?.login({
      signal: new AbortController().signal,
      prompt: async () => "my-key",
      notify: () => {},
    });
    expect(loginResult).toEqual({ type: "api_key", key: "my-key" });

    const stored = await provider.auth.apiKey?.resolve({
      ctx: { env: async () => undefined, fileExists: async () => false },
      credential: { type: "api_key", key: "stored-key" },
      signal: new AbortController().signal,
    });
    expect(stored).toEqual({ auth: { apiKey: "stored-key" }, env: undefined, source: "stored credential" });

    const emptyCtx = { env: async () => undefined, fileExists: async () => false };
    expect(
      await provider.auth.apiKey?.resolve({ ctx: emptyCtx, signal: new AbortController().signal }),
    ).toBeUndefined();

    writeFileSync(authPath, JSON.stringify({ opencode: { type: "api_key", key: "shared-key" } }));
    expect(
      await provider.auth.apiKey?.resolve({ ctx: emptyCtx, signal: new AbortController().signal }),
    ).toMatchObject({ auth: { apiKey: "shared-key" } });

    writeFileSync(authPath, JSON.stringify({ opencode: { type: "api_key" } }));
    expect(
      await provider.auth.apiKey?.resolve({ ctx: emptyCtx, signal: new AbortController().signal }),
    ).toBeUndefined();

    writeFileSync(
      authPath,
      JSON.stringify({ opencode: credential({ expires: Date.now() - 1_000 }) }),
    );
    const refreshOk = vi.fn(async () =>
      jsonResponse({ access_token: "acc-2", refresh_token: "ref-2", expires_in: 3600 }),
    );
    const refreshProvider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: refreshOk as unknown as typeof fetch,
    });
    const refreshedResolve = await refreshProvider.auth.apiKey?.resolve({
      ctx: emptyCtx,
      signal: new AbortController().signal,
    });
    expect(refreshedResolve).toMatchObject({ auth: { apiKey: "acc-2", headers: { "x-org-id": "org-1" } } });
    expect(JSON.parse(readFileSync(authPath, "utf8")).opencode).toMatchObject({ access: "acc-2", refresh: "ref-2" });

    const refreshFail = vi.fn(async () => jsonResponse({}, 500));
    writeFileSync(authPath, JSON.stringify({ opencode: credential({ expires: Date.now() - 1_000 }) }));
    const failingProvider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: refreshFail as unknown as typeof fetch,
    });
    expect(
      await failingProvider.auth.apiKey?.resolve({ ctx: emptyCtx, signal: new AbortController().signal }),
    ).toBeUndefined();

    const signedOut = vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400));
    writeFileSync(authPath, JSON.stringify({ opencode: credential({ expires: Date.now() - 1_000 }) }));
    const signedOutProvider = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: signedOut as unknown as typeof fetch,
    });
    expect(
      await signedOutProvider.auth.apiKey?.resolve({ ctx: emptyCtx, signal: new AbortController().signal }),
    ).toBeUndefined();

    writeFileSync(
      authPath,
      JSON.stringify({
        opencode: credential({ access: "old", refresh: "old-ref", expires: Date.now() - 1_000 }),
        "opencode-go": credential({ access: "new", refresh: "new-ref", expires: Date.now() + 3_600_000 }),
      }),
    );
    const siblingResolve = await signedOutProvider.auth.apiKey?.resolve({
      ctx: emptyCtx,
      signal: new AbortController().signal,
    });
    expect(siblingResolve).toMatchObject({ auth: { apiKey: "new" } });
  });

  it("propagates non-signed-out refresh errors through provider oauth and handles sibling mismatch", async () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    writeFileSync(
      authPath,
      JSON.stringify({
        opencode: credential({ access: "same", refresh: "same", expires: Date.now() - 1_000 }),
        "opencode-go": credential({ access: "same", refresh: "same", expires: Date.now() - 1_000 }),
      }),
    );
    const failing = vi.fn(async () => jsonResponse({}, 500));
    const provider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: failing as unknown as typeof fetch,
    });
    await expect(provider.auth.oauth?.refresh(credential(), new AbortController().signal)).rejects.toThrow(/HTTP 500/);

    const signedOut = vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400));
    const signedOutProvider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: signedOut as unknown as typeof fetch,
    });
    await expect(
      signedOutProvider.auth.oauth?.refresh(credential(), new AbortController().signal),
    ).rejects.toBeInstanceOf(OpenCodeSignedOutError);
  });

  it("handles model cache edge cases and refresh guard branches", async () => {
    const dir = makeDir();
    const modelsStorePath = join(dir, "models-store.json");
    writeFileSync(modelsStorePath, "{broken");
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ opencode: credential() }));
    const provider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: vi.fn(async () => jsonResponse({ opencode: { models: {} } })) as unknown as typeof fetch,
    });
    expect(provider.getAllModels?.()).toEqual(provider.getModels());

    const publish = vi.fn(async () => true);
    await provider.refreshModels?.({
      publish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(publish).not.toHaveBeenCalled();
    await provider.refreshModels?.({
      credential: credential(),
      publish,
      allowNetwork: false,
      signal: new AbortController().signal,
    });
    expect(publish).not.toHaveBeenCalled();
    await provider.refreshModels?.({
      credential: { type: "api_key" },
      publish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(publish).not.toHaveBeenCalled();

    const apiKeyProvider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: dir,
      fetchFn: vi.fn(async () => jsonResponse({ "opencode-go": { models: { x: {} } } })) as unknown as typeof fetch,
    });
    const before = apiKeyProvider.getModels().length;
    const apiPublish = vi.fn(async () => true);
    await apiKeyProvider.refreshModels?.({
      credential: { type: "api_key", key: "key" },
      publish: apiPublish,
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    expect(apiKeyProvider.getModels().length).toBe(before);
    expect(apiPublish).toHaveBeenCalled();

    const cacheDir = makeDir();
    writeFileSync(
      join(cacheDir, "models-store.json"),
      JSON.stringify({
        opencode: {
          models: [
            { id: "claude-fable-5", provider: "opencode" },
            { bad: true },
            { id: "other", provider: "other" },
          ],
        },
      }),
    );
    const cachedProvider = createOpenCodeProvider(OPENCODE_PROVIDER_ID, { agentDir: cacheDir });
    expect(cachedProvider.getModels().map((m) => m.id)).toEqual(["claude-fable-5"]);

    const emptyCacheDir = makeDir();
    writeFileSync(join(emptyCacheDir, "models-store.json"), JSON.stringify({ "opencode-go": { models: [] } }));
    const emptyCached = createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, { agentDir: emptyCacheDir });
    expect(emptyCached.getModels()).toEqual([]);

    const writeDir = makeDir();
    const writeStore = join(writeDir, "models-store.json");
    const filtered = createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
      agentDir: writeDir,
      fetchFn: vi.fn(async () => jsonResponse({ opencode: { models: { "claude-fable-5": {} } } })) as unknown as typeof fetch,
    });
    await filtered.refreshModels?.({
      credential: credential(),
      publish: vi.fn(async () => true),
      allowNetwork: true,
      signal: new AbortController().signal,
    });
    const persisted = JSON.parse(readFileSync(writeStore, "utf8"));
    expect(persisted.opencode.models.map((m: { id: string }) => m.id)).toEqual(["claude-fable-5"]);

    expect(pickOpenCodeDefaultModel({ opencode: ["unknown-model"] })).toBe("claude-fable-5");
    expect(pickOpenCodeDefaultModel()).toBe("claude-fable-5");
  });

  it("stores api-key credentials in the combined store helper and reads them back", () => {
    const dir = makeDir();
    const authPath = join(dir, "auth.json");
    storeOpenCodeAccountCredential(authPath, credential());
    const data = JSON.parse(readFileSync(authPath, "utf8"));
    data.opencode = { type: "api_key", key: "stored-key" };
    writeFileSync(authPath, JSON.stringify(data));
    const stored = readOpenCodeStoredCredential(authPath);
    expect(stored).toMatchObject({
      providerId: "opencode",
      credential: { type: "api_key", key: "stored-key" },
    });
  });
});
