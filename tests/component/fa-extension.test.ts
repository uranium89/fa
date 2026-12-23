import { describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, visibleWidth } from "@earendil-works/pi-tui";
import { readFaVersion } from "../../src/config/version.js";
import { createFaExtension } from "../../src/extension/index.js";

function createMockExtensionApi() {
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const tools = new Map<string, { execute: (...args: unknown[]) => Promise<unknown> }>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const flags = new Map<string, { default?: boolean | string }>();
  const flagValues = new Map<string, boolean | string>();
  const providers: unknown[] = [];
  const entries: Array<{ customType: string; data: unknown }> = [];

  const pi = {
    on(event: string, handler: (...args: unknown[]) => unknown) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerTool(def: { name: string; execute: (...args: unknown[]) => Promise<unknown> }) {
      tools.set(def.name, def);
    },
    registerCommand(name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) {
      commands.set(name, def);
    },
    registerFlag(name: string, opts: { default?: boolean | string }) {
      flags.set(name, opts);
      if (opts.default !== undefined) flagValues.set(name, opts.default);
    },
    getFlag(name: string) {
      return flagValues.get(name);
    },
    setFlagValue(name: string, val: boolean | string) {
      flagValues.set(name, val);
    },
    registerProvider(providerOrName: unknown) {
      providers.push(providerOrName);
    },
    appendEntry(customType: string, data: unknown) {
      entries.push({ customType, data });
    },
    events: { emit: vi.fn(), on: vi.fn(() => () => {}) },
  };

  return { pi: pi as unknown as ExtensionAPI & { setFlagValue: (n: string, v: boolean | string) => void }, handlers, tools, commands, flags, providers, entries };
}

function createMockContext(overrides: Partial<ExtensionContext> = {}) {
  const statuses = new Map<string, string | undefined>();
  const widgets = new Map<string, string[] | undefined>();
  const notifications: Array<{ message: string; type?: string }> = [];
  let headerFactory:
    | ((tui: TUI, theme: Theme) => Component & { dispose?(): void; setExpanded?(expanded: boolean): void })
    | undefined;

  const mockTheme = {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  } as unknown as Theme;

  const ctx = {
    cwd: "/repo",
    hasUI: true,
    mode: "tui",
    sessionManager: {
      getBranch: () => [],
      getEntries: () => [],
    },
    modelRegistry: {
      refresh: vi.fn(async () => ({ aborted: false, errors: new Map() })),
      getAll: () => [],
      getAvailable: () => [],
    },
    ui: {
      setStatus: (k: string, v: string | undefined) => statuses.set(k, v),
      setWidget: (k: string, v: string[] | undefined) => widgets.set(k, v),
      setHeader: (
        factory:
          | ((tui: TUI, theme: Theme) => Component & { dispose?(): void; setExpanded?(expanded: boolean): void })
          | undefined,
      ) => {
        headerFactory = factory;
      },
      notify: (message: string, type?: string) => notifications.push({ message, type }),
      theme: mockTheme,
    },
    ...overrides,
  };

  return {
    ctx: ctx as unknown as ExtensionContext,
    statuses,
    widgets,
    notifications,
    mockTheme,
    getHeaderFactory: () => headerFactory,
  };
}

describe("fa extension contract & UI hooks (Component + Contract + UI/UX)", () => {
  it("registers bundled astack skills, fpt provider, astack tool, flags, and commands", () => {
    const mock = createMockExtensionApi();
    const ext = createFaExtension();
    ext(mock.pi);

    expect(mock.flags.has("strict")).toBe(true);
    expect(mock.flags.has("scope")).toBe(true);
    expect(mock.tools.has("astack")).toBe(true);
    expect(mock.commands.has("phase")).toBe(true);
    expect(mock.commands.has("strict")).toBe(true);
    expect(mock.commands.has("scope")).toBe(true);
    expect(mock.commands.has("gate")).toBe(true);
    expect(mock.commands.has("gitops")).toBe(true);
    expect(mock.commands.has("hallmark")).toBe(true);
    expect(mock.commands.has("debug")).toBe(true);
    expect(mock.commands.has("refactor")).toBe(true);
    expect(mock.commands.has("review")).toBe(true);
    expect(mock.providers.length).toBeGreaterThanOrEqual(3);
    const registeredIds = mock.providers.map((provider) => (provider as { id?: string }).id);
    expect(registeredIds).toEqual(expect.arrayContaining(["fpt", "opencode", "opencode-go"]));

    const discoverHandlers = mock.handlers.get("resources_discover") ?? [];
    expect(discoverHandlers).toHaveLength(1);
    const discovered = discoverHandlers[0]!({ type: "resources_discover", cwd: "/repo", reason: "startup" }, {}) as {
      skillPaths?: string[];
    };
    expect(discovered.skillPaths?.[0]).toMatch(/skills$/);
  });

  it("injects astack_workflow section in before_agent_start and updates TUI status/widget", async () => {
    const mock = createMockExtensionApi();
    createFaExtension()(mock.pi);
    mock.pi.setFlagValue("strict", true);

    const { ctx, statuses, widgets } = createMockContext();
    for (const h of mock.handlers.get("session_start") ?? []) {
      await h({ type: "session_start", reason: "startup" }, ctx);
    }

    expect(statuses.get("fa-astack")).toContain("FRAME");
    expect(statuses.get("fa-astack")).toContain("STRICT");
    expect(widgets.get("fa-astack")?.join("\n")).toContain("Frame");

    const promptEvent = {
      type: "before_agent_start",
      messageType: "user",
      prompt: "implement feature",
      systemPrompt: "",
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    for (const h of mock.handlers.get("before_agent_start") ?? []) {
      await h(promptEvent, ctx);
    }
    expect(promptEvent.systemPromptOptions.sections.astack_workflow).toContain("frame -> recon -> contract");
    expect(promptEvent.systemPromptOptions.sections.astack_workflow).toMatch(/GitOps/i);
    expect(promptEvent.systemPromptOptions.sections.astack_workflow).toMatch(/DevSecOps/i);
  });

  it("blocks edit/write in strict mode until contract gate is met via tool_call", async () => {
    const mock = createMockExtensionApi();
    createFaExtension()(mock.pi);
    mock.pi.setFlagValue("strict", true);

    const { ctx } = createMockContext();
    for (const h of mock.handlers.get("session_start") ?? []) {
      await h({ type: "session_start", reason: "startup" }, ctx);
    }

    const toolCallHandlers = mock.handlers.get("tool_call") ?? [];
    const blocked = (await toolCallHandlers[0]!(
      { type: "tool_call", toolCallId: "1", toolName: "write", input: { path: "src/foo.ts", content: "x" } },
      ctx,
    )) as { block?: boolean; reason?: string } | undefined;

    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain("strict");
  });

  it("executes all astack tool actions and error paths through full phase loop", async () => {
    const mock = createMockExtensionApi();
    createFaExtension()(mock.pi);
    mock.pi.setFlagValue("strict", true);

    const { ctx, notifications } = createMockContext();
    for (const h of mock.handlers.get("session_start") ?? []) {
      await h({ type: "session_start", reason: "startup" }, ctx);
    }

    const tool = mock.tools.get("astack")!;
    const exec = (args: Record<string, unknown>) => tool.execute("call-1", args, undefined, undefined, ctx);
    const toolResult = mock.handlers.get("tool_result")![0]!;
    const runBash = async (command: string, text = "ok", isError = false) =>
      toolResult(
        {
          type: "tool_result",
          toolCallId: `bash-${Math.random()}`,
          toolName: "bash",
          input: { command },
          content: [{ type: "text", text }],
          isError,
        },
        ctx,
      );

    // Validation errors
    expect(((await exec({ action: "frame" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "set_scope", scope: "bad" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "recon" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "contract" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "design" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "build" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "verify" })) as { isError?: boolean }).isError).toBe(true);
    expect(((await exec({ action: "unknown_op" })) as { isError?: boolean }).isError).toBe(true);

    // Full loop — unexecuted commands are rejected in strict mode
    await exec({
      action: "frame",
      scope: "full",
      goal: "Add feature",
      observableBehavior: "Feature works",
      unknowns: ["none"],
    });
    expect(
      ((await exec({
        action: "recon",
        claims: [{ claim: "c1", evidence: "src/a.ts:1", status: "verified" }],
        baselineCommand: "pnpm test",
        baselineResult: "10 passing",
      })) as { isError?: boolean }).isError,
    ).toBe(true);

    await runBash("pnpm test", "10 passing");
    await exec({
      action: "recon",
      claims: [{ claim: "c1", evidence: "src/a.ts:1", status: "verified" }],
      baselineCommand: "pnpm test",
      baselineResult: "10 passing",
    });
    await exec({
      action: "contract",
      failingCheckCommand: "pnpm test",
      failingCheckOutput: "FAIL",
      testPlanPath: "TEST_PLAN.md",
    });
    await exec({
      action: "design",
      dataShapes: "type X = string",
      patternRecord: "no smell, no new abstraction",
      securityReview: "validates string input at boundary; no secrets",
    });
    await exec({
      action: "build",
      stepsCompleted: ["implemented X"],
    });
    expect(
      ((await exec({
        action: "verify",
        testPlanResults: ["1 Unit: pass"],
        fullSuiteCommand: "pnpm test",
        fullSuiteResult: "20 passing",
        artifactCommand: "node dist/cli.js --help",
        artifactResult: "exit 0",
        securityCheckCommand: "git diff --check && pnpm audit",
        securityCheckResult: "0 secrets, 0 critical advisories",
        diffReviewed: true,
      })) as { isError?: boolean }).isError,
    ).toBe(true);

    await runBash("node dist/cli.js --help", "usage");
    await runBash("git diff --check && pnpm audit", "clean");
    const verified = (await exec({
      action: "verify",
      testPlanResults: ["1 Unit: pass"],
      fullSuiteCommand: "pnpm test",
      fullSuiteResult: "20 passing",
      artifactCommand: "node dist/cli.js --help",
      artifactResult: "exit 0",
      securityCheckCommand: "git diff --check && pnpm audit",
      securityCheckResult: "0 secrets, 0 critical advisories",
      diffReviewed: true,
    })) as { content: Array<{ text: string }> };
    expect(verified.content[0]?.text).toContain("Verify gate recorded");

    const status = (await exec({ action: "status" })) as { content: Array<{ text: string }> };
    expect(status.content[0]?.text).toContain("verify");
    expect(status.content[0]?.text).toContain("evidence:");

    // Slash commands
    await mock.commands.get("phase")!.handler("", ctx);
    await mock.commands.get("phase")!.handler("bogus", ctx);
    await mock.commands.get("phase")!.handler("build", ctx);
    await mock.commands.get("gate")!.handler("", ctx);
    await mock.commands.get("strict")!.handler("off", ctx);
    await mock.commands.get("strict")!.handler("on", ctx);
    await mock.commands.get("scope")!.handler("small", ctx);
    await mock.commands.get("scope")!.handler("invalid", ctx);
    expect(notifications.length).toBeGreaterThanOrEqual(7);

    // Non-strict tool_call warning notification & always-on GitOps/DevSecOps blocking
    await mock.commands.get("strict")!.handler("off", ctx);
    await exec({ action: "set_scope", scope: "qa" });
    const toolCall = mock.handlers.get("tool_call")![0]!;
    const warnRes = await toolCall(
      { type: "tool_call", toolCallId: "2", toolName: "edit", input: { path: "src/x.ts" } },
      ctx,
    );
    expect(warnRes).toBeUndefined();
    expect(notifications.some((n) => n.type === "warning")).toBe(true);

    const blockedBash = (await toolCall(
      { type: "tool_call", toolCallId: "3", toolName: "bash", input: { command: "git push --force origin main" } },
      ctx,
    )) as { block?: boolean; reason?: string } | undefined;
    expect(blockedBash?.block).toBe(true);
    expect(blockedBash?.reason).toMatch(/GitOps|DevSecOps|force/i);

    await mock.commands.get("gitops")!.handler("", ctx);

    // Verify small scope requires securityCheckCommand/securityCheckResult even though design is skipped
    await mock.commands.get("scope")!.handler("small", ctx);
    await exec({
      action: "frame",
      scope: "small",
      goal: "Small secure fix",
      observableBehavior: "Works safely",
    });
    await exec({
      action: "contract",
      failingCheckCommand: "pnpm test",
      failingCheckOutput: "FAIL",
    });
    await exec({ action: "build", stepsCompleted: ["fixed"] });
    expect(
      ((await exec({
        action: "verify",
        fullSuiteCommand: "pnpm test",
        fullSuiteResult: "pass",
        artifactCommand: "node dist/cli.js --version",
        artifactResult: "0.1.2",
        diffReviewed: true,
      })) as { isError?: boolean }).isError,
    ).toBe(true);
    expect(
      ((await exec({
        action: "verify",
        fullSuiteCommand: "pnpm test",
        fullSuiteResult: "pass",
        artifactCommand: "node dist/cli.js --version",
        artifactResult: "0.1.2",
        securityCheckCommand: "git diff --check",
        securityCheckResult: "clean, no secrets",
        diffReviewed: true,
      })) as { isError?: boolean }).isError,
    ).toBeUndefined();

    // session_tree restoration & session_compact persistence
    for (const h of mock.handlers.get("session_tree") ?? []) {
      await h({ type: "session_tree", newLeafId: null, oldLeafId: null }, ctx);
    }
    const entriesBeforeCompact = mock.entries.length;
    for (const h of mock.handlers.get("session_compact") ?? []) {
      await h({ type: "session_compact" }, ctx);
    }
    expect(mock.entries.length).toBeGreaterThan(entriesBeforeCompact);

    // Hybrid mode warns on unverified commands instead of blocking
    await mock.commands.get("strict")!.handler("off", ctx);
    const hybridVerify = (await exec({
      action: "verify",
      fullSuiteCommand: "pnpm never-ran",
      fullSuiteResult: "pass",
      artifactCommand: "node dist/cli.js --version",
      artifactResult: "0.5.1",
      securityCheckCommand: "git diff --check",
      securityCheckResult: "clean",
      diffReviewed: true,
    })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(hybridVerify.isError).toBeUndefined();
    expect(hybridVerify.content[0]?.text).toContain("Warning:");

    // tool_result redacts accidental secret output and preserves structuredContent
    const syntheticToken = "AKIA" + "1234567890ABCDEF";
    const redactedResult = (await runBash("printenv", `KEY=${syntheticToken}`)) as {
      content?: Array<{ text: string }>;
      structuredContent?: unknown;
    };
    expect(redactedResult?.content?.[0]?.text).not.toContain(syntheticToken);
    expect(redactedResult?.content?.[0]?.text).toContain("[REDACTED:");

    // input handler expands /debug, /refactor, and /review
    const inputHandler = mock.handlers.get("input")![0]!;
    for (const skill of ["debug", "refactor", "review"]) {
      const expanded = (await inputHandler({ type: "input", text: `/${skill} target` }, ctx)) as {
        action: string;
        text: string;
      };
      expect(expanded).toEqual({ action: "transform", text: `/skill:${skill} target` });
    }

    // before_provider_request strips empty provider:{} for fpt only
    const reqHandler = mock.handlers.get("before_provider_request")![0]!;
    const fptCtx = { ...ctx, model: { provider: "fpt", id: "DeepSeek-V4.1-Flash" } };
    expect(reqHandler({ type: "before_provider_request", payload: { model: "x", provider: {} } }, fptCtx)).toEqual({
      model: "x",
    });
    const otherCtx = { ...ctx, model: { provider: "openrouter", id: "x" } };
    expect(
      reqHandler({ type: "before_provider_request", payload: { model: "x", provider: {} } }, otherCtx),
    ).toBeUndefined();
  });

  it("sets custom Fa startup header in tui mode, supports ctrl+o expansion, and skips non-tui modes", async () => {
    const mock = createMockExtensionApi();
    createFaExtension()(mock.pi);

    const tuiMock = createMockContext();
    for (const h of mock.handlers.get("session_start") ?? []) {
      await h({ type: "session_start", reason: "startup" }, tuiMock.ctx);
    }

    const factory = tuiMock.getHeaderFactory();
    expect(factory).toBeDefined();

    const header = factory!({} as TUI, tuiMock.mockTheme);
    const compactLines = header.render(100);
    const compactText = compactLines.join("\n");
    expect(compactText).toContain(`Fa v${readFaVersion()}`);
    expect(compactText).toContain("clear/exit");
    expect(compactText).toContain("Fa follows the astack workflow");
    expect(compactText).not.toContain("Pi v");
    expect(compactText).not.toContain("extend Pi");

    // Supports Ctrl+O expand/collapse
    expect(typeof header.setExpanded).toBe("function");
    header.setExpanded!(true);
    const expandedText = header.render(100).join("\n");
    expect(expandedText).toContain("/grill-me, /debug, /refactor, /review, /phase, /gate, /scope, /strict");
    expect(expandedText).toContain("to collapse startup help");

    header.setExpanded!(false);
    expect(header.render(100).join("\n")).toContain("Press ctrl+o to show full startup help.");

    // Wraps cleanly within narrow terminal width
    header.invalidate();
    const narrowLines = header.render(45);
    for (const line of narrowLines) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(45);
    }

    // Non-TUI mode must not set a TUI header
    const printMock = createMockContext({ mode: "print", hasUI: false });
    for (const h of mock.handlers.get("session_start") ?? []) {
      await h({ type: "session_start", reason: "startup" }, printMock.ctx);
    }
    expect(printMock.getHeaderFactory()).toBeUndefined();
  });
});
