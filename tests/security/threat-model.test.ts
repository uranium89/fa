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
});
