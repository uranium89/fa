import { describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createFaExtension } from "../../src/extension/index.js";

function createMockPi() {
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const tools = new Map<string, { execute: (...args: unknown[]) => Promise<unknown> }>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const sendUserMessage = vi.fn();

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
    registerFlag() {},
    getFlag() {
      return undefined;
    },
    registerProvider() {},
    appendEntry() {},
    sendUserMessage,
    events: { emit: vi.fn(), on: vi.fn(() => () => {}) },
  };

  return {
    pi: pi as unknown as ExtensionAPI,
    handlers,
    tools,
    commands,
    sendUserMessage,
  };
}

function createUiContext(overrides: {
  hasUI?: boolean;
  isIdle?: boolean;
  selectResults?: Array<string | undefined>;
  inputResult?: string | undefined;
} = {}) {
  const selectQueue = [...(overrides.selectResults ?? [])];
  const notifications: Array<{ message: string; type?: string }> = [];

  const ctx = {
    cwd: "/repo",
    hasUI: overrides.hasUI ?? true,
    mode: overrides.hasUI === false ? "print" : "tui",
    isIdle: () => overrides.isIdle ?? true,
    sessionManager: { getBranch: () => [], getEntries: () => [] },
    ui: {
      select: vi.fn(async () => selectQueue.shift()),
      input: vi.fn(async () => overrides.inputResult),
      notify: (message: string, type?: string) => notifications.push({ message, type }),
      setStatus: vi.fn(),
      setWidget: vi.fn(),
    },
  };

  return { ctx: ctx as unknown as ExtensionContext, notifications };
}

describe("grill-me command, input transform & ask_question tool (Component + Contract)", () => {
  it("registers ask_question tool and grill-me command", () => {
    const mock = createMockPi();
    createFaExtension()(mock.pi);

    expect(mock.tools.has("ask_question")).toBe(true);
    expect(mock.commands.has("grill-me")).toBe(true);
    expect((mock.handlers.get("input") ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it("ask_question supports single-choice, custom answer, multi-select, and non-UI fallback", async () => {
    const mock = createMockPi();
    createFaExtension()(mock.pi);
    const tool = mock.tools.get("ask_question")!;

    // Single select
    const { ctx: singleCtx } = createUiContext({ selectResults: ["(Recommended) Option A"] });
    const singleRes = (await tool.execute(
      "c1",
      { question: "Pick one?", options: ["(Recommended) Option A", "Option B"] },
      undefined,
      undefined,
      singleCtx,
    )) as { content: Array<{ text: string }>; details: { answers: string[] } };
    expect(singleRes.details.answers).toEqual(["(Recommended) Option A"]);
    expect(singleRes.content[0]?.text).toContain("Option A");

    // Custom "Other" input
    const { ctx: customCtx } = createUiContext({
      selectResults: ["Other (type custom answer)..."],
      inputResult: "My custom choice",
    });
    const customRes = (await tool.execute(
      "c2",
      { question: "Pick one?", options: ["Option A"] },
      undefined,
      undefined,
      customCtx,
    )) as { details: { answers: string[] } };
    expect(customRes.details.answers).toEqual(["My custom choice"]);

    // Multi-select
    const { ctx: multiCtx } = createUiContext({
      selectResults: ["[ ] Alpha", "[ ] Beta", "Done selecting"],
    });
    const multiRes = (await tool.execute(
      "c3",
      { question: "Pick many?", options: ["Alpha", "Beta"], isMultiSelect: true },
      undefined,
      undefined,
      multiCtx,
    )) as { details: { answers: string[] } };
    expect(multiRes.details.answers).toEqual(["Alpha", "Beta"]);

    // Non-interactive fallback
    const { ctx: headlessCtx } = createUiContext({ hasUI: false });
    const headlessRes = (await tool.execute(
      "c4",
      { question: "Pick one?", options: ["Option A"] },
      undefined,
      undefined,
      headlessCtx,
    )) as { isError?: boolean; content: Array<{ text: string }> };
    expect(headlessRes.isError).toBe(true);
    expect(headlessRes.content[0]?.text).toContain("non-interactive");
  });

  it("forwards /grill-me slash command and transforms /grill-me input to /skill:grill-me", async () => {
    const mock = createMockPi();
    createFaExtension()(mock.pi);

    const { ctx } = createUiContext({ isIdle: true });
    await mock.commands.get("grill-me")!.handler("new auth architecture", ctx as never);
    expect(mock.sendUserMessage).toHaveBeenCalledWith("/skill:grill-me new auth architecture", {
      expandPromptTemplates: true,
    });

    const inputHandler = mock.handlers.get("input")![0]!;
    expect(await inputHandler({ type: "input", text: "/grill-me design api", source: "interactive" }, ctx)).toEqual({
      action: "transform",
      text: "/skill:grill-me design api",
    });
    expect(await inputHandler({ type: "input", text: "/grill-me", source: "interactive" }, ctx)).toEqual({
      action: "transform",
      text: "/skill:grill-me",
    });
    expect(await inputHandler({ type: "input", text: "normal prompt", source: "interactive" }, ctx)).toEqual({
      action: "continue",
    });
  });
});
