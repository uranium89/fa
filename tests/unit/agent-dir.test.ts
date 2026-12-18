import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  readJsonObjectSafe,
  resolveFaAgentDir,
  seedFallbackFromPi,
  shouldAutoSelectFpt,
} from "../../src/config/agent-dir.js";

describe("agent dir resolution & ~/.pi fallback (Unit + Acceptance + Regression)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "fa-agentdir-"));
    dirs.push(dir);
    return dir;
  }

  it("defaults to ~/.fa/agent and honors FA_CODING_AGENT_DIR, PI_CODING_AGENT_DIR, ~, and --agent-dir precedence", () => {
    const home = "/tmp/fake-home";
    expect(resolveFaAgentDir([], {}, home)).toBe(join(home, ".fa", "agent"));
    expect(resolveFaAgentDir([], { PI_CODING_AGENT_DIR: "~/pi-custom" }, home)).toBe(join(home, "pi-custom"));
    expect(resolveFaAgentDir([], { FA_CODING_AGENT_DIR: "~" }, home)).toBe(home);
    expect(resolveFaAgentDir([], { FA_CODING_AGENT_DIR: "/tmp/custom-fa", PI_CODING_AGENT_DIR: "/tmp/pi" }, home)).toBe(
      "/tmp/custom-fa",
    );
    expect(
      resolveFaAgentDir(["--agent-dir", "/tmp/cli-fa"], { FA_CODING_AGENT_DIR: "/tmp/custom-fa" }, home),
    ).toBe("/tmp/cli-fa");
  });

  it("handles missing ~/.pi/agent directory and malformed json safely", () => {
    const root = makeTempDir();
    const faDir = join(root, ".fa", "agent");
    const missingPi = join(root, ".pi-missing", "agent");
    expect(seedFallbackFromPi(faDir, missingPi)).toEqual({ copied: [] });

    mkdirSync(faDir, { recursive: true });
    writeFileSync(join(faDir, "bad.json"), "{not-valid");
    writeFileSync(join(faDir, "arr.json"), "[1, 2, 3]");
    expect(readJsonObjectSafe(join(faDir, "bad.json"))).toEqual({});
    expect(readJsonObjectSafe(join(faDir, "missing.json"))).toEqual({});
    expect(readJsonObjectSafe(join(faDir, "arr.json"))).toEqual({});
  });

  it("copies auth.json and settings.json from ~/.pi/agent only when missing in ~/.fa/agent", () => {
    const root = makeTempDir();
    const piDir = join(root, ".pi", "agent");
    const faDir = join(root, ".fa", "agent");
    mkdirSync(piDir, { recursive: true });
    mkdirSync(faDir, { recursive: true });

    writeFileSync(join(piDir, "auth.json"), JSON.stringify({ openai: { type: "api_key", key: "pi-key" } }));
    writeFileSync(join(piDir, "settings.json"), JSON.stringify({ theme: "dark" }));
    // Pre-existing settings.json in ~/.fa/agent must not be overwritten
    writeFileSync(join(faDir, "settings.json"), JSON.stringify({ theme: "light" }));

    const result = seedFallbackFromPi(faDir, piDir);
    expect(result.copied).toEqual(["auth.json"]);
    expect(JSON.parse(readFileSync(join(faDir, "auth.json"), "utf8"))).toEqual({
      openai: { type: "api_key", key: "pi-key" },
    });
    expect(JSON.parse(readFileSync(join(faDir, "settings.json"), "utf8"))).toEqual({ theme: "light" });
  });

  it("auto-selects fpt when FPT_API_KEY env is set even if settings has a fallback defaultProvider, or when fpt auth is stored with no defaultProvider", () => {
    expect(shouldAutoSelectFpt({ FPT_API_KEY: "secret" }, {}, {})).toBe(true);
    expect(shouldAutoSelectFpt({ FPT_API_KEY: "secret" }, { defaultProvider: "openrouter" }, {})).toBe(true);
    expect(shouldAutoSelectFpt({}, { defaultProvider: "anthropic" }, { fpt: { type: "api_key", key: "stored" } })).toBe(false);
    expect(shouldAutoSelectFpt({}, { defaultProvider: "fpt" }, { fpt: { type: "api_key", key: "stored" } })).toBe(true);
    expect(shouldAutoSelectFpt({}, {}, { fpt: { type: "api_key", key: "stored" } })).toBe(true);
    expect(shouldAutoSelectFpt({}, {}, { fpt: { type: "oauth", access: "tok" } })).toBe(true);
    expect(shouldAutoSelectFpt({}, {}, { fpt: "invalid" })).toBe(false);
  });
});
