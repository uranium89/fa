import { isAbsolute, relative, resolve } from "node:path";
import {
  evaluateGitOpsDevSecOpsPolicy,
  formatWorkspaceSecuritySummary,
  type WorkspaceSecurityContext,
} from "./gitops-devsecops.js";

export type AstackScope = "full" | "small" | "qa";

export type AstackPhase = "frame" | "recon" | "contract" | "design" | "build" | "verify";

export interface TruthClaim {
  claim: string;
  evidence: string;
  status: "verified" | "false" | "unknown";
}

export interface FrameGate {
  goal: string;
  observableBehavior: string;
  unknowns: string[];
  scope: AstackScope;
  recordedAt: string;
}

export interface ReconGate {
  claims: TruthClaim[];
  baselineCommand: string;
  baselineResult: string;
  skippedReason?: string;
  recordedAt: string;
}

export interface ContractGate {
  failingCheckCommand: string;
  failingCheckOutput: string;
  testPlanPath: string;
  recordedAt: string;
}

export interface DesignGate {
  dataShapes: string;
  patternRecord: string;
  securityReview?: string;
  skippedReason?: string;
  recordedAt: string;
}

export interface BuildGate {
  stepsCompleted: string[];
  recordedAt: string;
}

export interface VerifyGate {
  testPlanResults: string[];
  fullSuiteCommand: string;
  fullSuiteResult: string;
  artifactCommand: string;
  artifactResult: string;
  securityCheckCommand?: string;
  securityCheckResult?: string;
  diffReviewed: boolean;
  recordedAt: string;
}

export interface AstackGates {
  frame?: FrameGate;
  recon?: ReconGate;
  contract?: ContractGate;
  design?: DesignGate;
  build?: BuildGate;
  verify?: VerifyGate;
}

export interface AstackState {
  scope: AstackScope;
  phase: AstackPhase;
  strict: boolean;
  gates: AstackGates;
  updatedAt: string;
}

export type FrameGateInput = Omit<FrameGate, "recordedAt">;
export type ReconGateInput = Omit<ReconGate, "recordedAt">;
export type ContractGateInput = Omit<ContractGate, "recordedAt">;
export type DesignGateInput = Omit<DesignGate, "recordedAt">;
export type BuildGateInput = Omit<BuildGate, "recordedAt">;
export type VerifyGateInput = Omit<VerifyGate, "recordedAt">;

export type GateName = keyof AstackGates;

export type GateInputMap = {
  frame: FrameGateInput;
  recon: ReconGateInput;
  contract: ContractGateInput;
  design: DesignGateInput;
  build: BuildGateInput;
  verify: VerifyGateInput;
};

export const ASTACK_ENTRY_TYPE = "fa:astack-state";

const FULL_PHASES: readonly AstackPhase[] = ["frame", "recon", "contract", "design", "build", "verify"];
const SMALL_PHASES: readonly AstackPhase[] = ["frame", "contract", "build", "verify"];
const QA_PHASES: readonly AstackPhase[] = ["frame", "recon"];

export function createInitialAstackState(strict = false): AstackState {
  return {
    scope: "full",
    phase: "frame",
    strict,
    gates: {},
    updatedAt: new Date().toISOString(),
  };
}

export function getAllowedPhases(scope: AstackScope): readonly AstackPhase[] {
  switch (scope) {
    case "full":
      return FULL_PHASES;
    case "small":
      return SMALL_PHASES;
    case "qa":
      return QA_PHASES;
  }
}

export function recordGateArtifact<K extends GateName>(
  state: AstackState,
  gate: K,
  input: GateInputMap[K],
): AstackState {
  const now = new Date().toISOString();
  const nextScope = gate === "frame" ? (input as FrameGateInput).scope : state.scope;
  const nextGates: AstackGates = {
    ...state.gates,
    [gate]: {
      ...input,
      recordedAt: now,
    },
  };

  return {
    ...state,
    scope: nextScope,
    gates: nextGates,
    updatedAt: now,
  };
}

function getMissingPrerequisites(state: AstackState, targetPhase: AstackPhase): string[] {
  const allowed = getAllowedPhases(state.scope);
  const targetIndex = allowed.indexOf(targetPhase);
  if (targetIndex === -1) {
    return [`Phase "${targetPhase}" is not part of "${state.scope}" scope (${allowed.join(" -> ")})`];
  }

  const missing: string[] = [];
  for (let i = 0; i < targetIndex; i++) {
    const reqPhase = allowed[i];
    if (reqPhase && !state.gates[reqPhase]) {
      missing.push(reqPhase);
    }
  }
  return missing;
}

export function advancePhase(
  state: AstackState,
  targetPhase: AstackPhase,
): { ok: true; state: AstackState } | { ok: false; reason: string } {
  const allowed = getAllowedPhases(state.scope);
  if (!allowed.includes(targetPhase)) {
    return {
      ok: false,
      reason: `Phase "${targetPhase}" is invalid for scope "${state.scope}". Allowed phases: ${allowed.join(" -> ")}.`,
    };
  }

  const missing = getMissingPrerequisites(state, targetPhase);
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `Cannot advance to "${targetPhase}" before recording gate(s): ${missing.join(", ")}.`,
    };
  }

  return {
    ok: true,
    state: {
      ...state,
      phase: targetPhase,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function setAstackScope(state: AstackState, scope: AstackScope): AstackState {
  const allowed = getAllowedPhases(scope);
  const nextPhase = allowed.includes(state.phase) ? state.phase : "frame";
  return {
    ...state,
    scope,
    phase: nextPhase,
    updatedAt: new Date().toISOString(),
  };
}

export function setAstackStrict(state: AstackState, strict: boolean): AstackState {
  return {
    ...state,
    strict,
    updatedAt: new Date().toISOString(),
  };
}

export type TargetPathKind = "test_plan" | "test" | "source" | "outside";

export function classifyTargetPath(rawPath: string, cwd: string): TargetPathKind {
  if (!rawPath || rawPath.trim() === "") {
    return "source";
  }

  const resolved = resolve(cwd, rawPath);
  const rel = relative(cwd, resolved).replace(/\\/g, "/");

  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    return "outside";
  }

  if (rel === "TEST_PLAN.md") {
    return "test_plan";
  }

  if (
    rel.startsWith("tests/") ||
    rel.startsWith("test/") ||
    rel.startsWith("__tests__/") ||
    /(^|\/)[^/]+\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) ||
    /(^|\/)test_[^/]+\.py$/.test(rel) ||
    /(^|\/)[^/]+_test\.(py|go|rs)$/.test(rel)
  ) {
    return "test";
  }

  return "source";
}

export type ToolCallPolicyDecision =
  | { allowed: true; warning?: string }
  | { allowed: false; reason: string };

const PHASE_OBJECTIVES: Record<AstackPhase, string> = {
  frame: "State one-sentence goal, observable behavior, unknowns, and scope (`full`, `small`, or `qa`); call `astack` action='frame'.",
  recon: "Verify code claims with `path:line` or executed commands, run the baseline test suite, then call `astack` action='recon'.",
  contract: "Write the failing check and update `TEST_PLAN.md`, run the check to observe failure, then call `astack` action='contract'.",
  design: "Name data shapes, pattern choice (or 'no smell, no new abstraction'), and DevSecOps `securityReview`; call `astack` action='design'.",
  build: "Implement minimal red-green-refactor steps within the mapped blast radius, keeping the suite green; call `astack` action='build'.",
  verify: "Execute `TEST_PLAN.md` rows, full suite, real artifact, security check, and `git diff`; call `astack` action='verify'.",
};

function detectShellSourceMutation(command: string): boolean {
  if (!command.trim()) return false;
  return (
    /\bsed\s+-i(?:\b|['"])/.test(command) ||
    /\bperl\s+-[a-z]*i[a-z]*p?\b/.test(command) ||
    /\bSet-Content\b|\bAdd-Content\b|\bOut-File\b/i.test(command)
  );
}

export function evaluateToolCallPolicy(
  state: AstackState,
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
  workspaceContext?: WorkspaceSecurityContext,
): ToolCallPolicyDecision {
  const secDecision = evaluateGitOpsDevSecOpsPolicy(toolName, input, cwd, workspaceContext);
  if (!secDecision.allowed) {
    return secDecision;
  }

  if (toolName === "bash" || toolName === "powershell") {
    const command = typeof input.command === "string" ? input.command : "";
    const inPreBuild = state.phase === "frame" || state.phase === "recon" || state.phase === "design" || state.phase === "contract";
    if (detectShellSourceMutation(command) && (state.scope === "qa" || inPreBuild)) {
      if (state.strict) {
        return {
          allowed: false,
          reason: `astack strict mode: in-place shell file mutation via "${toolName}" is blocked during scope="${state.scope}", phase="${state.phase}". Use edit/write after recording the required gate.`,
        };
      }
      return {
        allowed: true,
        warning: `astack warning: in-place shell mutation via "${toolName}" during scope="${state.scope}", phase="${state.phase}".`,
      };
    }
    return secDecision;
  }

  if (toolName !== "edit" && toolName !== "write") {
    return secDecision;
  }

  const warnings: string[] = [];
  if (secDecision.warning) {
    warnings.push(secDecision.warning);
  }

  const rawPath = typeof input.path === "string" ? input.path : "";
  const targetKind = classifyTargetPath(rawPath, cwd);

  if (state.strict) {
    if (state.scope === "qa") {
      return {
        allowed: false,
        reason:
          `astack strict mode: "${toolName}" is blocked in "qa" scope. Re-frame to "small" or "full" scope using the astack tool or /scope before modifying files.`,
      };
    }

    if (state.phase === "frame" || state.phase === "recon") {
      return {
        allowed: false,
        reason:
          `astack strict mode: "${toolName}" on "${rawPath}" is blocked during "${state.phase}" phase. Complete Frame/Recon and advance to "contract" first.`,
      };
    }

    if (state.phase === "design") {
      return {
        allowed: false,
        reason:
          `astack strict mode: "${toolName}" on "${rawPath}" is blocked during "design" phase. Record the Design gate and advance to "build" first.`,
      };
    }

    if (state.phase === "contract") {
      if (targetKind === "test" || targetKind === "test_plan") {
        return warnings.length > 0 ? { allowed: true, warning: warnings.join(" ") } : { allowed: true };
      }
      return {
        allowed: false,
        reason:
          `astack strict mode: during "contract" phase, "${toolName}" is only allowed on TEST_PLAN.md or test files (blocked "${rawPath}"). Write the failing check first, record the Contract gate, then advance to "build".`,
      };
    }

    // build or verify
    if (!state.gates.contract) {
      return {
        allowed: false,
        reason: `astack strict mode: "${toolName}" requires a recorded Contract gate before editing.`,
      };
    }
    if (state.scope === "full" && !state.gates.design) {
      return {
        allowed: false,
        reason: `astack strict mode: "${toolName}" in "full" scope requires a recorded Design gate (including securityReview) before editing.`,
      };
    }

    return warnings.length > 0 ? { allowed: true, warning: warnings.join(" ") } : { allowed: true };
  }

  // Hybrid (non-strict) mode: emit actionable warnings when prerequisite gates are skipped
  if (state.scope === "qa") {
    warnings.push(`astack warning: modifying "${rawPath}" while scope is "qa". Consider /scope small or full.`);
  } else if (targetKind === "source" && !state.gates.contract) {
    warnings.push(`astack warning: editing "${rawPath}" before recording the Contract gate (TEST_PLAN.md + failing check).`);
  }

  return warnings.length > 0 ? { allowed: true, warning: warnings.join(" ") } : { allowed: true };
}

export interface SessionBranchEntry {
  type: string;
  customType?: string;
  data?: unknown;
}

export function reconstructAstackState(
  branchEntries: readonly SessionBranchEntry[],
  defaultStrict = false,
): AstackState {
  for (let i = branchEntries.length - 1; i >= 0; i--) {
    const entry = branchEntries[i];
    if (entry?.type === "custom" && entry.customType === ASTACK_ENTRY_TYPE && isAstackState(entry.data)) {
      return entry.data;
    }
  }
  return createInitialAstackState(defaultStrict);
}

function isAstackState(value: unknown): value is AstackState {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<AstackState>;
  return (
    (candidate.scope === "full" || candidate.scope === "small" || candidate.scope === "qa") &&
    (candidate.phase === "frame" ||
      candidate.phase === "recon" ||
      candidate.phase === "contract" ||
      candidate.phase === "design" ||
      candidate.phase === "build" ||
      candidate.phase === "verify") &&
    typeof candidate.strict === "boolean" &&
    typeof candidate.gates === "object" &&
    candidate.gates !== null
  );
}

function formatProjectCommands(commands: WorkspaceSecurityContext["commands"]): string | undefined {
  if (!commands) return undefined;
  const parts: string[] = [];
  if (commands.test) parts.push(`test=\`${commands.test}\``);
  if (commands.typecheck) parts.push(`typecheck=\`${commands.typecheck}\``);
  if (commands.lint) parts.push(`lint=\`${commands.lint}\``);
  if (commands.build) parts.push(`build=\`${commands.build}\``);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

export function formatAstackPromptSection(
  state: AstackState,
  workspaceContext?: WorkspaceSecurityContext,
  sessionContext?: string,
): string {
  const phases = getAllowedPhases(state.scope);
  const completed = phases.filter((p) => Boolean(state.gates[p]));
  const modeLabel = state.strict ? "STRICT (edits gated)" : "HYBRID (soft warnings)";

  const lines = [
    "Follow the astack workflow with a built-in GitOps process and DevSecOps mindset: make the smallest, secure, declarative change the repository can prove correct.",
    "Core rules:",
    "1. Codebase is the source of truth (run code, read types/call sites; cite path:line or command).",
    "2. Every behavior claim ends with an executable check from TEST_PLAN.md / 20 test types.",
    "3. A design pattern is an answer to a named smell or force. No smell, no pattern.",
    "4. GitOps process: keep infrastructure/CI/app changes declarative and PR-ready; prefer feature branches over direct edits on main/master; never force-push or run imperative cluster/IaC apply commands.",
    "5. DevSecOps mindset: review threat surface, least privilege, and input boundaries in Design; never hardcode or log secrets/API keys; verify with secret/diff/dependency/IaC checks in Verify.",
    "Coding discipline: read files before editing; reuse existing helpers/types; keep diffs minimal (never fix unrelated code in the same change).",
    "",
    `Active state: scope=${state.scope}, phase=${state.phase}, mode=${modeLabel}`,
    `Phase loop for ${state.scope}: ${phases.join(" -> ")}`,
    `Active phase objective (${state.phase}): ${PHASE_OBJECTIVES[state.phase]}`,
    `Recorded gates: ${completed.length > 0 ? completed.join(", ") : "none"}`,
  ];

  if (workspaceContext) {
    lines.push(`Workspace context: ${formatWorkspaceSecuritySummary(workspaceContext)}`);
    const commandsLine = formatProjectCommands(workspaceContext.commands);
    if (commandsLine) {
      lines.push(`Project commands: ${commandsLine}`);
    }
    if (workspaceContext.instructionFiles && workspaceContext.instructionFiles.length > 0) {
      lines.push(`Repo instructions: read ${workspaceContext.instructionFiles.join(", ")} for project conventions.`);
    }
  }

  if (sessionContext?.trim()) {
    lines.push(sessionContext.trim());
  }

  lines.push("Use the `astack` tool to record each gate artifact (including `securityReview` in Design and `securityCheckCommand`/`securityCheckResult` in Verify) and advance phases in order.");
  lines.push("Load `/skill:debug`, `/skill:refactor`, `/skill:review`, `/skill:gitops`, or `/skill:devsecops` when relevant.");

  return lines.join("\n");
}

export function formatAstackStatusBar(state: AstackState): string {
  const phaseLabel = state.phase.toUpperCase();
  const strictBadge = state.strict ? " STRICT" : "";
  return `astack:${phaseLabel} [${state.scope}${strictBadge}]`;
}

export function formatAstackWidget(state: AstackState): string[] {
  const phases = getAllowedPhases(state.scope);
  const checklist = phases
    .map((phase) => {
      const title = phase.charAt(0).toUpperCase() + phase.slice(1);
      if (state.gates[phase]) return `✓ ${title}`;
      if (state.phase === phase) return `▶ ${title}`;
      return `○ ${title}`;
    })
    .join("  ");

  const lines = [`astack (${state.scope}${state.strict ? ", strict" : ""}): ${checklist}`];
  if (state.gates.frame?.goal) {
    lines.push(`Goal: ${state.gates.frame.goal}`);
  }
  return lines;
}
