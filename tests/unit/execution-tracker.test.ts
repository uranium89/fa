import { describe, expect, it } from "vitest";
import {
  createExecutionSummary,
  EXECUTION_ENTRY_TYPE,
  findMatchingCommand,
  formatSessionExecutionContext,
  hasGitDiffBeenRun,
  reconstructExecutionSummary,
  recordToolExecution,
  wasFileReadInSession,
} from "../../src/astack/execution-tracker.js";

describe("execution-tracker (Unit + Security)", () => {
  it("tracks read files, modified files, and executed commands with normalized paths", () => {
    let summary = createExecutionSummary();
    summary = recordToolExecution(summary, "read", { path: "src/app.ts" }, "code", false, "/repo");
    summary = recordToolExecution(summary, "edit", { path: "/repo/src/app.ts" }, "ok", false, "/repo");
    summary = recordToolExecution(summary, "write", { path: "src/failed.ts" }, "err", true, "/repo");
    summary = recordToolExecution(summary, "bash", { command: "pnpm  run   build && pnpm test" }, "PASS", false, "/repo");

    expect(wasFileReadInSession(summary, "/repo/src/app.ts", "/repo")).toBe(true);
    expect(wasFileReadInSession(summary, "src/other.ts", "/repo")).toBe(false);
    expect(summary.modifiedFiles).toEqual(["src/app.ts"]);
    expect(summary.commands).toHaveLength(1);
    expect(summary.commands[0]?.command).toBe("pnpm run build && pnpm test");

    // Matches full command and chained sub-segments, not partial substrings
    expect(findMatchingCommand(summary, "pnpm test").matched).toBe(true);
    expect(findMatchingCommand(summary, "pnpm run build").matched).toBe(true);
    expect(findMatchingCommand(summary, "test").matched).toBe(false);
    expect(findMatchingCommand(summary, "   ").matched).toBe(false);
  });

  it("detects git diff runs and ignores git diff --help", () => {
    let summary = createExecutionSummary();
    summary = recordToolExecution(summary, "bash", { command: "git diff --help" }, "usage", false, "/repo");
    expect(hasGitDiffBeenRun(summary)).toBe(false);

    summary = recordToolExecution(summary, "bash", { command: "git status && git diff --stat" }, "1 file", false, "/repo");
    expect(hasGitDiffBeenRun(summary)).toBe(true);
  });

  it("redacts secrets in recorded commands and output snippets and enforces ring-buffer bounds", () => {
    const fakeKey = "AKIA" + "1234567890ABCDEF";
    let summary = createExecutionSummary();
    summary = recordToolExecution(
      summary,
      "bash",
      { command: `curl -H "X-Key: ${fakeKey}" https://example.com` },
      `leaked ${fakeKey} ${"x".repeat(400)}`,
      false,
      "/repo",
    );
    expect(summary.commands[0]?.command).not.toContain(fakeKey);
    expect(summary.commands[0]?.command).toContain("[REDACTED:");
    expect(summary.commands[0]?.outputSnippet).not.toContain(fakeKey);
    expect(summary.commands[0]?.outputSnippet.length).toBeLessThanOrEqual(240);

    for (let i = 0; i < 45; i++) {
      summary = recordToolExecution(summary, "bash", { command: `echo ${i}` }, "ok", false, "/repo");
    }
    expect(summary.commands).toHaveLength(40);
    expect(summary.commands[0]?.command).toBe("echo 5");

    for (let i = 0; i < 105; i++) {
      summary = recordToolExecution(summary, "read", { path: `file-${i}.ts` }, "ok", false, "/repo");
    }
    expect(summary.readFiles).toHaveLength(100);
  });

  it("reconstructs persisted state and formats compact session context", () => {
    let summary = createExecutionSummary();
    expect(formatSessionExecutionContext(summary)).toBeUndefined();

    for (let i = 0; i < 9; i++) {
      summary = recordToolExecution(summary, "edit", { path: `src/f${i}.ts` }, "ok", false, "/repo");
    }
    summary = recordToolExecution(summary, "bash", { command: "pnpm test" }, "fail", true, "/repo");

    const restored = reconstructExecutionSummary([
      { type: "custom", customType: EXECUTION_ENTRY_TYPE, data: { invalid: true } },
      { type: "custom", customType: EXECUTION_ENTRY_TYPE, data: summary },
    ]);
    expect(restored.modifiedFiles).toHaveLength(9);

    const formatted = formatSessionExecutionContext(restored);
    expect(formatted).toContain("Modified this session:");
    expect(formatted).toContain("(+1 more)");
    expect(formatted).toContain("`pnpm test` (error)");

    expect(reconstructExecutionSummary([]).commands).toEqual([]);
  });
});
