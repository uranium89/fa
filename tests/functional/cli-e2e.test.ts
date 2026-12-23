import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { createFaExtension } from "../../src/extension/index.js";

const execFileAsync = promisify(execFile);

describe("fa CLI end-to-end, skill discovery & auth regression (Functional #3 + Smoke #7 + Regression #6)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("boots built CLI with --version, --help, --list-models, and auth check fpt", async () => {
    const tempAgentDir = mkdtempSync(join(tmpdir(), "fa-e2e-"));
    dirs.push(tempAgentDir);

    writeFileSync(
      join(tempAgentDir, "models-store.json"),
      JSON.stringify({
        fpt: {
          models: [
            {
              id: "Qwen3-Coder-480B-A35B-Instruct",
              name: "Qwen3-Coder-480B-A35B-Instruct",
              api: "openai-completions",
              provider: "fpt",
              baseUrl: "https://token-api.fpt.ai/v1",
              reasoning: true,
              input: ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 262144,
              maxTokens: 8192,
            },
          ],
          checkedAt: Date.now(),
        },
      }),
    );

    const env = {
      ...process.env,
      FA_CODING_AGENT_DIR: tempAgentDir,
      FPT_API_KEY: "test-fpt-key",
    };
    delete env.OPENCODE_API_KEY;

    const { stdout: versionOut } = await execFileAsync("node", ["dist/cli.js", "--version"], { env, encoding: "utf8" });
    expect(versionOut.trim()).toBeTruthy();

    const { stdout: helpOut } = await execFileAsync("node", ["dist/cli.js", "--help"], { env, encoding: "utf8" });
    expect(helpOut).toContain("--strict");
    expect(helpOut).toContain("--scope");

    const { stdout: modelsOut } = await execFileAsync(
      "node",
      ["dist/cli.js", "--list-models", "fpt", "--offline"],
      { env, encoding: "utf8" },
    );
    expect(modelsOut).toContain("fpt");
    expect(modelsOut).toContain("Qwen3-Coder-480B-A35B-Instruct");

    const { stdout: authReadyOut } = await execFileAsync("node", ["dist/cli.js", "auth", "check", "fpt", "--json"], {
      env,
      encoding: "utf8",
    });
    expect(JSON.parse(authReadyOut)).toEqual({ status: "ready", provider: "fpt" });

    const envWithoutKey = { ...env };
    delete envWithoutKey.FPT_API_KEY;
    await expect(
      execFileAsync("node", ["dist/cli.js", "auth", "check", "fpt"], { env: envWithoutKey, encoding: "utf8" }),
    ).rejects.toThrow();

    writeFileSync(
      join(tempAgentDir, "auth.json"),
      JSON.stringify({
        opencode: {
          type: "oauth",
          access: "e2e-access",
          refresh: "e2e-refresh",
          expires: Date.now() + 3_600_000,
          metadata: { server: "https://opencode.ai/console", orgID: "org-1" },
        },
      }),
    );
    const { stdout: opencodeReadyOut } = await execFileAsync(
      "node",
      ["dist/cli.js", "auth", "check", "opencode", "--json"],
      { env, encoding: "utf8" },
    );
    expect(JSON.parse(opencodeReadyOut)).toEqual({ status: "ready", provider: "opencode" });
    const emptyAgentDir = mkdtempSync(join(tmpdir(), "fa-e2e-empty-"));
    dirs.push(emptyAgentDir);
    await expect(
      execFileAsync("node", ["dist/cli.js", "auth", "check", "opencode"], {
        env: { ...env, FA_CODING_AGENT_DIR: emptyAgentDir },
        encoding: "utf8",
      }),
    ).rejects.toThrow();
  });

  it("loads all 5 bundled astack skills and fpt provider through real Pi AgentSession", async () => {
    const tempAgentDir = mkdtempSync(join(tmpdir(), "fa-skills-"));
    dirs.push(tempAgentDir);

    const settingsManager = SettingsManager.create(process.cwd(), tempAgentDir);
    const services = await createAgentSessionServices({
      cwd: process.cwd(),
      agentDir: tempAgentDir,
      settingsManager,
      resourceLoaderOptions: {
        noSkills: true,
        noExtensions: true,
        extensionFactories: [
          {
            name: "fa-astack",
            factory: createFaExtension(),
          },
        ],
      },
    });

    const { session } = await createAgentSessionFromServices({
      services,
      sessionManager: SessionManager.inMemory(),
    });
    await session.bindExtensions({});

    const skillNames = services.resourceLoader.getSkills().skills.map((s) => s.name).sort();
    expect(skillNames).toEqual([
      "astack",
      "codebase-truth",
      "debug",
      "design-patterns",
      "devsecops",
      "gitops",
      "grill-me",
      "hallmark",
      "refactor",
      "review",
      "test-confidence",
      "test-types",
    ]);
    expect(session.getActiveToolNames()).toContain("astack");
    expect(session.getActiveToolNames()).toContain("ask_question");
    expect(services.modelRuntime.getProvider("fpt")).toBeDefined();
    expect(services.modelRuntime.getProvider("opencode")).toBeDefined();
    expect(services.modelRuntime.getProvider("opencode-go")).toBeDefined();
    session.dispose();
  });
});
