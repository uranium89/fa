import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("cross-platform installer & release packaging (Functional #3 + Contract #4 + Smoke #7)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("passes POSIX shell syntax check on install.sh and validates install.ps1 contract", async () => {
    await execFileAsync("sh", ["-n", "install.sh"]);
    const ps1 = readFileSync("install.ps1", "utf8");
    expect(ps1).toContain("Get-FileHash");
    expect(ps1).toContain("Expand-Archive");
    expect(ps1).toContain("fa.cmd");
    expect(ps1).toContain("22.19");
  });

  it("packages release artifacts and installs fa cleanly via install.sh against local release URL", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "fa-install-e2e-"));
    dirs.push(workDir);

    const releaseDir = join(workDir, "release");
    const installDir = join(workDir, "fa-home");
    const binDir = join(workDir, "bin");
    const fakeHome = join(workDir, "user-home");
    const agentDir = join(workDir, "agent-dir");

    // 1. Package release artifacts (.tar.gz, .zip, SHA256SUMS.txt)
    await execFileAsync("node", ["scripts/package-release.mjs", "--out", releaseDir]);

    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    const version = pkg.version;
    const tgzPath = join(releaseDir, `fa-v${version}.tar.gz`);
    const zipPath = join(releaseDir, `fa-v${version}.zip`);
    const sumsPath = join(releaseDir, "SHA256SUMS.txt");

    expect(existsSync(tgzPath)).toBe(true);
    expect(existsSync(zipPath)).toBe(true);
    expect(existsSync(sumsPath)).toBe(true);

    const sums = readFileSync(sumsPath, "utf8");
    expect(sums).toContain(`fa-v${version}.tar.gz`);
    expect(sums).toContain(`fa-v${version}.zip`);

    // 2. Run install.sh from local file:// release URL (mirrors curl | sh in offline sandbox)
    const env = {
      ...process.env,
      HOME: fakeHome,
      FA_VERSION: version,
      FA_RELEASE_BASE_URL: `file://${resolve(releaseDir)}`,
      FA_INSTALL_DIR: installDir,
      FA_BIN_DIR: binDir,
      FA_SKIP_PATH_UPDATE: "1",
    };

    await execFileAsync("sh", ["install.sh"], { env, encoding: "utf8" });

    const installedCli = join(binDir, "fa");
    expect(existsSync(installedCli)).toBe(true);
    expect(existsSync(join(installDir, "app", "dist", "cli.js"))).toBe(true);

    const { stdout: verOut } = await execFileAsync(installedCli, ["--version"], {
      env: { ...env, FA_CODING_AGENT_DIR: agentDir },
      encoding: "utf8",
    });
    expect(verOut.trim()).toBe(version);

    const { stdout: helpOut } = await execFileAsync(
      installedCli,
      ["--agent-dir", agentDir, "--help"],
      { env, encoding: "utf8" },
    );
    expect(helpOut).toContain("--strict");
  }, 60_000);
});
