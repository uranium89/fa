import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/app.js";
import { DEFAULT_OPENCODE_CONSOLE_URL, type OpenCodeAccountCredential } from "../../src/providers/opencode.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function storedCredential(overrides: Partial<OpenCodeAccountCredential> = {}): OpenCodeAccountCredential {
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

describe("fa auth opencode CLI (Component)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    delete process.env.FA_CODING_AGENT_DIR;
    delete process.env.OPENCODE_API_KEY;
    process.exitCode = undefined;
  });

  function makeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "fa-opencode-cli-"));
    dirs.push(dir);
    return dir;
  }

  it("fa auth login opencode runs device flow, stores both providers, and selects a default model", async () => {
    const agentDir = makeDir();
    process.env.FA_CODING_AGENT_DIR = agentDir;
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/auth/device/code")) {
        return jsonResponse({
          device_code: "dev-1",
          user_code: "ABCD",
          verification_uri_complete: "https://opencode.ai/console/device?code=ABCD",
          expires_in: 600,
          interval: 0,
        });
      }
      if (url.endsWith("/auth/device/token")) {
        return jsonResponse({ access_token: "acc-1", refresh_token: "ref-1", expires_in: 3600, org_id: "org-1" });
      }
      if (url.endsWith("/api/user")) return jsonResponse({ id: "user-1", email: "dev@example.com" });
      if (url.endsWith("/api/orgs")) return jsonResponse([{ id: "org-1", name: "Personal" }]);
      if (url.endsWith("/api/v1/models")) {
        return jsonResponse({ opencode: { models: { "claude-haiku-4-5": {}, "claude-fable-5": {} } } });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const mainSpy = vi.fn(async () => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runCli(["auth", "login", "opencode"], {
        fetchFn: fetchSpy as unknown as typeof fetch,
        mainFn: mainSpy,
      });
      expect(mainSpy).not.toHaveBeenCalled();
      const output = logSpy.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(output).toContain("https://opencode.ai/console/device?code=ABCD");
      expect(output).toContain("ABCD");
      expect(output).not.toContain("acc-1");
      expect(output).not.toContain("ref-1");
    } finally {
      logSpy.mockRestore();
    }

    expect(process.exitCode).toBeUndefined();
    const auth = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"));
    expect(auth.opencode).toMatchObject({ type: "oauth", access: "acc-1", refresh: "ref-1" });
    expect(auth["opencode-go"]).toMatchObject({ type: "oauth", access: "acc-1", refresh: "ref-1" });
    const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    expect(settings).toEqual({ defaultProvider: "opencode", defaultModel: "claude-fable-5" });

    const modelsRequest = requests.find((r) => r.url.endsWith("/api/v1/models"));
    expect((modelsRequest?.init?.headers as Record<string, string>).authorization).toBe("Bearer acc-1");
    expect((modelsRequest?.init?.headers as Record<string, string>)["x-org-id"]).toBe("org-1");
  });

  it("fa auth check opencode reports ready, refreshes expired tokens, and reports not_ready", async () => {
    delete process.env.OPENCODE_API_KEY;
    const agentDir = makeDir();
    process.env.FA_CODING_AGENT_DIR = agentDir;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runCli(["auth", "check", "opencode", "--json"]);
      expect(process.exitCode).toBe(1);
      expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]))).toEqual({
        status: "not_ready",
        provider: "opencode",
      });

      process.exitCode = undefined;
      writeFileSync(
        join(agentDir, "auth.json"),
        JSON.stringify({
          opencode: storedCredential({ expires: Date.now() - 1_000 }),
          "opencode-go": storedCredential({ expires: Date.now() - 1_000 }),
        }),
      );
      const fetchSpy = vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith("/auth/device/token")) {
          return jsonResponse({ access_token: "acc-2", refresh_token: "ref-2", expires_in: 3600, org_id: "org-1" });
        }
        throw new Error(`unexpected ${String(input)}`);
      });
      await runCli(["auth", "check", "opencode", "--json"], {
        fetchFn: fetchSpy as unknown as typeof fetch,
        mainFn: vi.fn(async () => {}),
      });
      expect(process.exitCode).toBe(0);
      expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]))).toEqual({
        status: "ready",
        provider: "opencode",
      });
      const auth = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"));
      expect(auth.opencode).toMatchObject({ access: "acc-2", refresh: "ref-2" });
      expect(auth["opencode-go"]).toMatchObject({ access: "acc-2", refresh: "ref-2" });

      process.exitCode = undefined;
      process.env.OPENCODE_API_KEY = "env-key";
      await runCli(["auth", "check", "opencode"]);
      expect(process.exitCode).toBe(0);
      expect(logSpy.mock.calls.at(-1)?.[0]).toBe("ready");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("fa auth logout opencode removes both providers and best-effort revokes the refresh token", async () => {
    const agentDir = makeDir();
    process.env.FA_CODING_AGENT_DIR = agentDir;
    writeFileSync(
      join(agentDir, "auth.json"),
      JSON.stringify({
        fpt: { type: "api_key", key: "fpt-key" },
        opencode: storedCredential(),
        "opencode-go": storedCredential(),
      }),
    );
    const revokeSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`${DEFAULT_OPENCODE_CONSOLE_URL}/auth/oauth/revoke`);
      expect(String(init?.body)).toContain("token=ref-1");
      return new Response(null, { status: 200 });
    });
    const mainSpy = vi.fn(async () => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runCli(["auth", "logout", "opencode"], {
        fetchFn: revokeSpy as unknown as typeof fetch,
        mainFn: mainSpy,
      });
      expect(revokeSpy).toHaveBeenCalledTimes(1);
    } finally {
      logSpy.mockRestore();
    }
    const auth = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"));
    expect(auth.opencode).toBeUndefined();
    expect(auth["opencode-go"]).toBeUndefined();
    expect(auth.fpt).toBeDefined();

    // Revocation failure must not fail logout
    const failSpy = vi.fn(async () => {
      throw new Error("network down");
    });
    const logSpy2 = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runCli(["auth", "logout", "opencode"], {
        fetchFn: failSpy as unknown as typeof fetch,
        mainFn: mainSpy,
      });
    } finally {
      logSpy2.mockRestore();
    }
    expect(process.exitCode ?? 0).toBe(0);
    expect(existsSync(join(agentDir, "auth.json"))).toBe(true);
  });

  it("accepts the opencode-go alias for login/logout/check commands", async () => {
    const agentDir = makeDir();
    process.env.FA_CODING_AGENT_DIR = agentDir;
    writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ "opencode-go": storedCredential() }));
    const mainSpy = vi.fn(async () => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runCli(["auth", "check", "opencode-go"], { mainFn: mainSpy });
      expect(process.exitCode).toBe(0);
      expect(logSpy.mock.calls.at(-1)?.[0]).toBe("ready");
    } finally {
      logSpy.mockRestore();
    }
  });
});
