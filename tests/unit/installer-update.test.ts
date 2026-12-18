import { describe, expect, it, vi } from "vitest";
import { buildUpdateCommand, isSelfUpdateCommand, runCli } from "../../src/app.js";

describe("fa update routing & platform installer dispatch (Unit + Regression)", () => {
  it("distinguishes self-update (`fa update`) from Pi package updates (`fa update <pkg>`)", () => {
    expect(isSelfUpdateCommand(["update"])).toBe(true);
    expect(isSelfUpdateCommand(["update", "--from-source"])).toBe(true);
    expect(isSelfUpdateCommand(["update", "--version", "0.1.0"])).toBe(true);
    expect(isSelfUpdateCommand(["update", "npm:some-pkg"])).toBe(false);
    expect(isSelfUpdateCommand(["install", "npm:some-pkg"])).toBe(false);
  });

  it("builds POSIX sh command on macOS/Linux and PowerShell command on Windows", () => {
    const posix = buildUpdateCommand("darwin", ["update", "--from-source"], {});
    expect(posix.command).toBe("sh");
    expect(posix.args[0]).toBe("-c");
    expect(posix.args[1]).toContain("install.sh");
    expect(posix.args[1]).toContain("--from-source");

    const win = buildUpdateCommand("win32", ["update"], {});
    expect(win.command).toBe("powershell");
    expect(win.args.join(" ")).toContain("install.ps1");
  });

  it("invokes updater instead of main() for `fa update`, and delegates `fa update <pkg>` to main()", async () => {
    const mainSpy = vi.fn(async () => {});
    const updateSpy = vi.fn(async () => 0);

    await runCli(["update"], { mainFn: mainSpy, runUpdateFn: updateSpy });
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(mainSpy).not.toHaveBeenCalled();

    await runCli(["update", "npm:pi-example"], { mainFn: mainSpy, runUpdateFn: updateSpy });
    expect(mainSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });
});
