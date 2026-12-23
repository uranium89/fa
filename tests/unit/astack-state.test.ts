import { describe, expect, it } from "vitest";
import {
  advancePhase,
  classifyTargetPath,
  createInitialAstackState,
  evaluateToolCallPolicy,
  formatAstackPromptSection,
  formatAstackWidget,
  getAllowedPhases,
  recordGateArtifact,
  reconstructAstackState,
  setAstackScope,
  setAstackStrict,
  type AstackPhase,
  type AstackScope,
} from "../../src/astack/state.js";

describe("astack state machine (Unit + Property + Formal State Space)", () => {
  it("starts in frame phase with full scope by default", () => {
    const state = createInitialAstackState();
    expect(state.phase).toBe("frame");
    expect(state.scope).toBe("full");
    expect(state.strict).toBe(false);
    expect(state.gates).toEqual({});
  });

  it("enforces phase order and gate prerequisites in full scope", () => {
    let state = createInitialAstackState(true);

    // Cannot jump directly to build without frame/recon/contract/design
    const jumpToBuild = advancePhase(state, "build");
    expect(jumpToBuild.ok).toBe(false);

    // Record frame gate -> can advance to recon
    state = recordGateArtifact(state, "frame", {
      goal: "Add FPT provider",
      observableBehavior: "fa uses FPT API",
      unknowns: [],
      scope: "full",
    });
    const toRecon = advancePhase(state, "recon");
    expect(toRecon.ok).toBe(true);
    if (!toRecon.ok) return;
    state = toRecon.state;

    // Cannot skip recon to contract
    expect(advancePhase(state, "contract").ok).toBe(false);

    state = recordGateArtifact(state, "recon", {
      claims: [{ claim: "FPT uses OpenAI completions", evidence: "docs:1", status: "verified" }],
      baselineCommand: "pnpm test",
      baselineResult: "0 passing",
    });
    const toContract = advancePhase(state, "contract");
    expect(toContract.ok).toBe(true);
    if (!toContract.ok) return;
    state = toContract.state;

    state = recordGateArtifact(state, "contract", {
      failingCheckCommand: "pnpm test",
      failingCheckOutput: "FAIL expected module",
      testPlanPath: "TEST_PLAN.md",
    });
    const toDesign = advancePhase(state, "design");
    expect(toDesign.ok).toBe(true);
    if (!toDesign.ok) return;
    state = toDesign.state;

    state = recordGateArtifact(state, "design", {
      dataShapes: "FptConfig",
      patternRecord: "no smell, no new abstraction",
    });
    const toBuild = advancePhase(state, "build");
    expect(toBuild.ok).toBe(true);
    if (!toBuild.ok) return;
    state = toBuild.state;

    state = recordGateArtifact(state, "build", {
      stepsCompleted: ["Add fpt provider"],
    });
    const toVerify = advancePhase(state, "verify");
    expect(toVerify.ok).toBe(true);
  });

  it("allows small scope to go Frame -> Contract -> Build -> Verify", () => {
    expect(getAllowedPhases("small")).toEqual(["frame", "contract", "build", "verify"]);

    let state = createInitialAstackState(true);
    state = recordGateArtifact(state, "frame", {
      goal: "Fix typo",
      observableBehavior: "Help prints correctly",
      unknowns: [],
      scope: "small",
    });

    const toContract = advancePhase(state, "contract");
    expect(toContract.ok).toBe(true);
    if (!toContract.ok) return;
    state = toContract.state;

    state = recordGateArtifact(state, "contract", {
      failingCheckCommand: "pnpm test",
      failingCheckOutput: "FAIL",
      testPlanPath: "TEST_PLAN.md",
    });
    const toBuild = advancePhase(state, "build");
    expect(toBuild.ok).toBe(true);
  });

  it("exhaustive formal check: strict mode write-gating across all (scope, phase, tool, targetPath)", () => {
    const scopes: AstackScope[] = ["full", "small", "qa"];
    const phases: AstackPhase[] = ["frame", "recon", "contract", "design", "build", "verify"];
    const tools = ["read", "bash", "edit", "write"];
    const targets = [
      { path: "src/app.ts", kind: "source" as const },
      { path: "tests/app.test.ts", kind: "test" as const },
      { path: "TEST_PLAN.md", kind: "test_plan" as const },
    ];

    for (const scope of scopes) {
      for (const phase of phases) {
        let state = createInitialAstackState(true);
        state = {
          ...state,
          scope,
          phase,
          gates:
            phase === "build" || phase === "verify"
              ? {
                  contract: {
                    failingCheckCommand: "pnpm test",
                    failingCheckOutput: "FAIL",
                    testPlanPath: "TEST_PLAN.md",
                    recordedAt: "2026-12-18T00:00:00Z",
                  },
                  ...(scope === "full"
                    ? {
                        design: {
                          dataShapes: "X",
                          patternRecord: "no smell, no new abstraction",
                          securityReview: "no security surface",
                          recordedAt: "2026-12-18T00:00:00Z",
                        },
                      }
                    : {}),
                }
              : {},
        };

        for (const tool of tools) {
          for (const target of targets) {
            const decision = evaluateToolCallPolicy(state, tool, { path: target.path }, "/repo");
            if (tool === "read" || tool === "bash") {
              expect(decision.allowed).toBe(true);
              continue;
            }
            if (scope === "qa") {
              expect(decision.allowed).toBe(false);
              continue;
            }
            if (phase === "frame" || phase === "recon" || phase === "design") {
              expect(decision.allowed).toBe(false);
            } else if (phase === "contract") {
              expect(decision.allowed).toBe(target.kind === "test" || target.kind === "test_plan");
            } else {
              expect(decision.allowed).toBe(true);
            }
          }
        }
      }
    }
  });

  it("in non-strict hybrid mode, allows writes with a soft warning when contract gate is missing", () => {
    const state = createInitialAstackState(false);
    const decision = evaluateToolCallPolicy(state, "write", { path: "src/index.ts" }, "/repo");
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.warning).toMatch(/contract/i);
    }
  });

  it("reconstructs branch state from custom session entries", () => {
    const initial = createInitialAstackState(false);
    const updated = recordGateArtifact(initial, "frame", {
      goal: "Goal",
      observableBehavior: "Obs",
      unknowns: [],
      scope: "small",
    });
    const restored = reconstructAstackState([
      { type: "message", message: {} },
      { type: "custom", customType: "fa:astack-state", data: { invalid: true } },
      { type: "custom", customType: "fa:astack-state", data: updated },
    ]);
    expect(restored.scope).toBe("small");
    expect(restored.gates.frame?.goal).toBe("Goal");

    const fallback = reconstructAstackState([{ type: "custom", customType: "fa:astack-state", data: null }], true);
    expect(fallback.strict).toBe(true);
  });

  it("handles qa scope, setAstackScope, setAstackStrict, path classification, and widget formatting", () => {
    expect(getAllowedPhases("qa")).toEqual(["frame", "recon"]);

    let state = createInitialAstackState(false);
    state = setAstackScope(state, "qa");
    expect(state.scope).toBe("qa");
    expect(advancePhase(state, "build").ok).toBe(false);

    const qaWarn = evaluateToolCallPolicy(state, "edit", { path: "src/foo.ts" }, "/repo");
    expect(qaWarn.allowed).toBe(true);
    if (qaWarn.allowed) {
      expect(qaWarn.warning).toContain("qa");
    }

    state = setAstackStrict(state, true);
    expect(state.strict).toBe(true);

    expect(classifyTargetPath("", "/repo")).toBe("source");
    expect(classifyTargetPath("../outside.ts", "/repo")).toBe("outside");
    expect(classifyTargetPath("TEST_PLAN.md", "/repo")).toBe("test_plan");
    expect(classifyTargetPath("src/foo.spec.ts", "/repo")).toBe("test");

    const widget = formatAstackWidget(
      recordGateArtifact(state, "frame", {
        goal: "Ship fa",
        observableBehavior: "CLI works",
        unknowns: [],
        scope: "full",
      }),
    );
    expect(widget.join("\n")).toContain("Goal: Ship fa");
  });

  it("requires design gate in strict full-scope build, gates in-place shell mutations, and formats phase-focused prompts", () => {
    let state = createInitialAstackState(true);
    state = {
      ...state,
      scope: "full",
      phase: "build",
      gates: {
        contract: {
          failingCheckCommand: "pnpm test",
          failingCheckOutput: "FAIL",
          testPlanPath: "TEST_PLAN.md",
          recordedAt: "2026-12-18T00:00:00Z",
        },
      },
    };
    const missingDesign = evaluateToolCallPolicy(state, "edit", { path: "src/app.ts" }, "/repo");
    expect(missingDesign.allowed).toBe(false);
    if (!missingDesign.allowed) {
      expect(missingDesign.reason).toContain("Design gate");
    }

    const strictFrame = createInitialAstackState(true);
    expect(
      evaluateToolCallPolicy(strictFrame, "bash", { command: "sed -i 's/a/b/' src/app.ts" }, "/repo").allowed,
    ).toBe(false);
    const hybridFrame = createInitialAstackState(false);
    const hybridWarn = evaluateToolCallPolicy(
      hybridFrame,
      "powershell",
      { command: "Set-Content src/app.ts hi" },
      "/repo",
    );
    expect(hybridWarn.allowed).toBe(true);
    if (hybridWarn.allowed) {
      expect(hybridWarn.warning).toMatch(/shell mutation/i);
    }

    const prompt = formatAstackPromptSection(
      state,
      {
        isGitRepo: true,
        branch: "feat/test",
        isProtectedBranch: false,
        isGitOpsRepo: false,
        ecosystems: ["node"],
        availableScanners: [],
        commands: { test: "pnpm test", lint: "pnpm run lint" },
        instructionFiles: ["AGENTS.md", "TEST_PLAN.md"],
      },
      "Modified this session: src/app.ts",
    );
    expect(prompt).toContain("Active phase objective (build):");
    expect(prompt).toContain("Project commands: test=`pnpm test`, lint=`pnpm run lint`");
    expect(prompt).toContain("Repo instructions: read AGENTS.md, TEST_PLAN.md");
    expect(prompt).toContain("Modified this session: src/app.ts");
    expect(prompt).toContain("/skill:debug");
    expect(prompt).toContain("/skill:refactor");
    expect(prompt).toContain("/skill:review");
  });
});
