import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createFaExtension } from "../../src/extension/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");

function createMockPi() {
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const sendUserMessage = vi.fn();

  const pi = {
    on(event: string, handler: (...args: unknown[]) => unknown) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerTool() {},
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
    commands,
    sendUserMessage,
  };
}

function createMockCtx(isIdle = true) {
  return {
    cwd: "/repo",
    hasUI: true,
    mode: "tui",
    isIdle: () => isIdle,
    sessionManager: { getBranch: () => [], getEntries: () => [] },
    ui: {
      notify: vi.fn(),
      setStatus: vi.fn(),
      setWidget: vi.fn(),
    },
  } as unknown as ExtensionContext;
}

describe("hallmark skill bundle & /hallmark command (Component + Contract)", () => {
  it("forwards /hallmark command and transforms /hallmark input to /skill:hallmark", async () => {
    const mock = createMockPi();
    createFaExtension()(mock.pi);

    expect(mock.commands.has("hallmark")).toBe(true);

    const idleCtx = createMockCtx(true);
    await mock.commands.get("hallmark")!.handler("landing page for developer CLI", idleCtx);
    expect(mock.sendUserMessage).toHaveBeenCalledWith("/skill:hallmark landing page for developer CLI", {
      expandPromptTemplates: true,
    });

    const busyCtx = createMockCtx(false);
    await mock.commands.get("hallmark")!.handler("redesign src/web", busyCtx);
    expect(mock.sendUserMessage).toHaveBeenCalledWith("/skill:hallmark redesign src/web", {
      deliverAs: "followUp",
      expandPromptTemplates: true,
    });

    const inputHandler = mock.handlers.get("input")![0]!;
    expect(await inputHandler({ type: "input", text: "/hallmark pricing page", source: "interactive" }, idleCtx)).toEqual({
      action: "transform",
      text: "/skill:hallmark pricing page",
    });
    expect(await inputHandler({ type: "input", text: "/hallmark", source: "interactive" }, idleCtx)).toEqual({
      action: "transform",
      text: "/skill:hallmark",
    });
  });

  it("bundles Hallmark runtime payload without upstream test or harness-installer scripts", () => {
    const hallmarkDir = join(repoRoot, "skills", "hallmark");
    expect(existsSync(join(hallmarkDir, "SKILL.md"))).toBe(true);
    expect(existsSync(join(hallmarkDir, "LICENSE"))).toBe(true);
    expect(existsSync(join(hallmarkDir, "references", "themes", "index.json"))).toBe(true);
    expect(existsSync(join(hallmarkDir, "scripts", "theme.mjs"))).toBe(true);
    expect(existsSync(join(hallmarkDir, "scripts", "sloplint.mjs"))).toBe(true);

    // Excluded upstream dev/installer artifacts
    expect(existsSync(join(hallmarkDir, "scripts", "install.mjs"))).toBe(false);
    expect(existsSync(join(hallmarkDir, "scripts", "install-hook.mjs"))).toBe(false);
    expect(existsSync(join(hallmarkDir, "scripts", "theme.test.mjs"))).toBe(false);
    expect(existsSync(join(hallmarkDir, "agents"))).toBe(false);
  });
});
