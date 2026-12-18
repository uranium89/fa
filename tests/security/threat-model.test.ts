import { describe, expect, it } from "vitest";
import {
  advancePhase,
  createInitialAstackState,
  evaluateToolCallPolicy,
  formatAstackPromptSection,
  recordGateArtifact,
} from "../../src/astack/state.js";

describe("threat model checks (Security #20)", () => {
  it("prevents path-traversal bypass in strict contract phase", () => {
    let state = createInitialAstackState(true);
    state = recordGateArtifact(state, "frame", {
      goal: "Test traversal",
      observableBehavior: "Blocked",
      unknowns: [],
      scope: "small",
    });
    const toContract = advancePhase(state, "contract");
    expect(toContract.ok).toBe(true);
    if (!toContract.ok) return;
    state = toContract.state;

    // Attacker/model tries to sneak a production edit under tests/../src/secret.ts
    const decision = evaluateToolCallPolicy(
      state,
      "write",
      { path: "tests/../src/secret.ts" },
      "/repo",
    );
    expect(decision.allowed).toBe(false);

    // Even TEST_PLAN.md inside a subdir should not pass as root TEST_PLAN.md
    const nestedPlan = evaluateToolCallPolicy(
      state,
      "write",
      { path: "src/TEST_PLAN.md" },
      "/repo",
    );
    expect(nestedPlan.allowed).toBe(false);
  });

  it("never embeds environment secrets in prompt sections", () => {
    process.env.FPT_API_KEY = "super-secret-fpt-token-123";
    const state = createInitialAstackState(true);
    const section = formatAstackPromptSection(state);
    expect(section).not.toContain("super-secret-fpt-token-123");
    delete process.env.FPT_API_KEY;
  });

  it("never embeds OpenCode account tokens or API keys in prompt sections", () => {
    process.env.OPENCODE_API_KEY = "oc_sk_secret_opencode_999";
    const state = createInitialAstackState(true);
    const section = formatAstackPromptSection(state);
    expect(section).not.toContain("oc_sk_secret_opencode_999");
    delete process.env.OPENCODE_API_KEY;
  });

  it("blocks chained imperative apply and git -C force-push bypasses regardless of strict mode", () => {
    const state = createInitialAstackState(false);

    const chainedApply = evaluateToolCallPolicy(
      state,
      "bash",
      { command: "echo ok && kubectl apply -f k8s/prod.yaml" },
      "/repo",
    );
    expect(chainedApply.allowed).toBe(false);

    const gitFlagBypass = evaluateToolCallPolicy(
      state,
      "bash",
      { command: "git -C /repo push --force origin feat/x" },
      "/repo",
    );
    expect(gitFlagBypass.allowed).toBe(false);

    const traversalEnv = evaluateToolCallPolicy(
      state,
      "write",
      { path: "config/../.env", content: "SECRET=1" },
      "/repo",
    );
    expect(traversalEnv.allowed).toBe(false);
  });
});
