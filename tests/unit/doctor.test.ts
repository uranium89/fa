import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDoctorReport,
  compareVersions,
  formatDoctorReport,
  MIN_NODE_VERSION,
  runDoctor,
  type DoctorCheck,
  type DoctorReport,
} from "../../src/commands/doctor.js";

describe("fa doctor diagnostics (Unit + Component + Security)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "fa-doctor-"));
    dirs.push(dir);
    return dir;
  }

  function tempRepo(branch?: string): string {
    const dir = tempDir();
    if (branch) {
      mkdirSync(join(dir, ".git"), { recursive: true });
      writeFileSync(join(dir, ".git", "HEAD"), `ref: refs/heads/${branch}\n`, "utf8");
    }
    return dir;
  }

  function check(report: DoctorReport, id: DoctorCheck["id"]): DoctorCheck {
    const found = report.checks.find((entry) => entry.id === id);
    if (!found) throw new Error(`missing check: ${id}`);
    return found;
  }

  function reportFor(overrides: Partial<Parameters<typeof buildDoctorReport>[0]> = {}): DoctorReport {
    return buildDoctorReport({
      agentDir: tempDir(),
      cwd: tempDir(),
      env: {},
      nodeVersion: MIN_NODE_VERSION,
      platform: "linux",
      pathEnv: "",
      ...overrides,
    });
  }

  it("compares semver-ish versions", () => {
    expect(compareVersions(MIN_NODE_VERSION, MIN_NODE_VERSION)).toBe(0);
    expect(compareVersions("v22.20.1", MIN_NODE_VERSION)).toBeGreaterThan(0);
    expect(compareVersions("20.11.1", MIN_NODE_VERSION)).toBeLessThan(0);
    expect(compareVersions("not-a-version", "0.0.0")).toBe(0);
  });

  it("fails the runtime check on old Node and passes on the minimum", () => {
    const old = reportFor({ nodeVersion: "18.20.0" });
    expect(check(old, "runtime").status).toBe("fail");
    expect(old.summary.fail).toBe(1);

    const minimum = reportFor({ nodeVersion: MIN_NODE_VERSION });
    expect(check(minimum, "runtime").status).toBe("ok");
    expect(minimum.summary.fail).toBe(0);
  });

  it("warns when the agent dir is missing or auth.json is world-readable", () => {
    const missing = reportFor({ agentDir: join(tempDir(), "missing") });
    expect(check(missing, "agent-dir").status).toBe("warn");

    const agentDir = tempDir();
    const authPath = join(agentDir, "auth.json");
    writeFileSync(authPath, "{}", "utf8");
    chmodSync(authPath, 0o644);
    const loose = reportFor({ agentDir });
    expect(check(loose, "agent-dir").status).toBe("warn");
    expect(check(loose, "agent-dir").detail).toContain("permissions");

    chmodSync(authPath, 0o600);
    const tight = reportFor({ agentDir });
    expect(check(tight, "agent-dir").status).toBe("ok");
  });

  it("reports provider credentials by presence only, never their values", () => {
    const none = reportFor();
    expect(check(none, "credentials").status).toBe("warn");
    expect(check(none, "credentials").hint).toBeTruthy();

    const withEnv = reportFor({ env: { FPT_API_KEY: "super-secret-fpt-key" } });
    expect(check(withEnv, "credentials").status).toBe("ok");
    expect(check(withEnv, "credentials").detail).toContain("fpt");
    expect(JSON.stringify(withEnv)).not.toContain("super-secret-fpt-key");

    const agentDir = tempDir();
    writeFileSync(
      join(agentDir, "auth.json"),
      JSON.stringify({ opencode: { type: "api_key", key: "sk-opencode-secret" } }),
      "utf8",
    );
    const stored = reportFor({ agentDir });
    expect(check(stored, "credentials").status).toBe("ok");
    expect(JSON.stringify(stored)).not.toContain("sk-opencode-secret");
  });

  it("summarizes the workspace and warns on a protected branch", () => {
    const mainRepo = tempRepo("main");
    writeFileSync(join(mainRepo, "package.json"), "{}", "utf8");
    const onMain = reportFor({ cwd: mainRepo });
    expect(check(onMain, "workspace").status).toBe("warn");
    expect(check(onMain, "workspace").detail).toContain("main");
    expect(check(onMain, "workspace").detail).toContain("node");

    const featureRepo = tempRepo("feat/x");
    const onFeature = reportFor({ cwd: featureRepo });
    expect(check(onFeature, "workspace").status).toBe("ok");

    const notRepo = reportFor();
    expect(check(notRepo, "workspace").status).toBe("ok");
    expect(check(notRepo, "workspace").detail).toContain("not a git repo");
  });

  it("prints human and JSON reports and exits non-zero only on failures", () => {
    const lines: string[] = [];
    const okCode = runDoctor({
      agentDir: tempDir(),
      cwd: tempDir(),
      env: {},
      nodeVersion: MIN_NODE_VERSION,
      platform: "linux",
      pathEnv: "",
      write: (line) => lines.push(line),
    });
    expect(okCode).toBe(0);
    expect(lines.join("\n")).toContain("fa doctor");
    expect(lines.join("\n")).toMatch(/warning/);

    const json: string[] = [];
    const failCode = runDoctor({
      agentDir: tempDir(),
      cwd: tempDir(),
      env: {},
      nodeVersion: "18.0.0",
      platform: "linux",
      pathEnv: "",
      json: true,
      write: (line) => json.push(line),
    });
    expect(failCode).toBe(1);
    const parsed = JSON.parse(json.join("\n")) as DoctorReport;
    expect(parsed.summary.fail).toBe(1);
    expect(parsed.checks.map((entry) => entry.id)).toContain("runtime");
  });

  it("formats a report with status symbols and a summary", () => {
    const text = formatDoctorReport(reportFor());
    expect(text).toContain("✓");
    expect(text).toContain("Runtime");
    expect(text).toMatch(/0 failed/);
  });
});
