import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as barrel from "../../src/index.js";

describe("runCli orchestration & public barrel exports (Component)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    delete process.env.FA_CODING_AGENT_DIR;
    delete process.env.FPT_API_KEY;
    delete process.env.FPT_BASE_URL;
  });

  function makeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "fa-app-"));
    dirs.push(dir);
    return dir;
  }

  it("exports expected public API from src/index.ts", () => {
    expect(barrel.runCli).toBeTypeOf("function");
    expect(barrel.createFaExtension).toBeTypeOf("function");
    expect(barrel.createFptProvider).toBeTypeOf("function");
    expect(barrel.createInitialAstackState).toBeTypeOf("function");
    expect(barrel.resolveFaAgentDir).toBeTypeOf("function");
  });

  it("pre-warms fpt models via fetchFn and auto-selects fpt when defaultProvider is unset", async () => {
    const agentDir = makeDir();
    process.env.FA_CODING_AGENT_DIR = agentDir;
    process.env.FPT_API_KEY = "test-key";
    process.env.FPT_BASE_URL = "https://fpt.example/v1";

    const mainSpy = vi.fn(async () => {});
    const fetchSpy = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          object: "list",
          data: [{ id: "Qwen3-Coder-480B-A35B-Instruct", object: "model" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    await barrel.runCli(["-p", "hello"], {
      fetchFn: fetchSpy as unknown as typeof fetch,
      mainFn: mainSpy,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(mainSpy).toHaveBeenCalledTimes(1);
    const [passedArgs, mainOpts] = mainSpy.mock.calls[0]!;
    expect(passedArgs).toEqual([
      "--provider",
      "fpt",
      "--model",
      "Qwen3-Coder-480B-A35B-Instruct",
      "-p",
      "hello",
    ]);
    expect(mainOpts?.extensionFactories).toHaveLength(1);

    const store = JSON.parse(readFileSync(join(agentDir, "models-store.json"), "utf8")) as {
      fpt?: { models?: Array<{ id: string }> };
    };
    expect(store.fpt?.models?.[0]?.id).toBe("Qwen3-Coder-480B-A35B-Instruct");
  });

  it("handles fpt auth logout and non-ready check cleanly", async () => {
    const agentDir = makeDir();
    process.env.FA_CODING_AGENT_DIR = agentDir;
    writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ fpt: { type: "api_key", key: "k" } }));

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await barrel.runCli(["auth", "check", "fpt"]);
      expect(process.exitCode).toBe(0);

      await barrel.runCli(["auth", "logout", "fpt"]);
      const afterLogout = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8")) as Record<string, unknown>;
      expect(afterLogout.fpt).toBeUndefined();

      await barrel.runCli(["auth", "check", "fpt", "--json"]);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = undefined;
      logSpy.mockRestore();
    }
  });
});
