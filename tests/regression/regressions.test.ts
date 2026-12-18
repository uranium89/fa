import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/app.js";

describe("regression suite (Regression #6)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    delete process.env.FA_CODING_AGENT_DIR;
    delete process.env.PI_CODING_AGENT_DIR;
    delete process.env.FPT_API_KEY;
  });

  it("sets PI_CODING_AGENT_DIR before main() runs and respects --agent-dir isolation", async () => {
    const customDir = mkdtempSync(join(tmpdir(), "fa-reg-"));
    dirs.push(customDir);

    let observedEnvDir: string | undefined;
    const mainSpy = vi.fn(async () => {
      observedEnvDir = process.env.PI_CODING_AGENT_DIR;
    });

    await runCli(["--agent-dir", customDir, "--offline"], { mainFn: mainSpy });
    expect(observedEnvDir).toBe(customDir);
  });

  it("does not inject --provider fpt when user explicitly passes --provider or --model", async () => {
    const customDir = mkdtempSync(join(tmpdir(), "fa-reg-"));
    dirs.push(customDir);
    process.env.FA_CODING_AGENT_DIR = customDir;
    process.env.FPT_API_KEY = "k";

    const fetchSpy = vi.fn(async () => {
      return new Response(JSON.stringify({ object: "list", data: [{ id: "Qwen3-32B" }] }), { status: 200 });
    });
    const mainSpy = vi.fn(async () => {});

    await runCli(["--provider", "anthropic", "--model", "claude-sonnet-4-5", "-p", "hi"], {
      fetchFn: fetchSpy as unknown as typeof fetch,
      mainFn: mainSpy,
    });

    expect(mainSpy.mock.calls[0]?.[0]).toEqual([
      "--provider",
      "anthropic",
      "--model",
      "claude-sonnet-4-5",
      "-p",
      "hi",
    ]);
  });
});
