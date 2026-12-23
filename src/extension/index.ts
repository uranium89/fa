import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  createExecutionSummary,
  EXECUTION_ENTRY_TYPE,
  type ExecutionSummary,
  findMatchingCommand,
  formatSessionExecutionContext,
  hasGitDiffBeenRun,
  reconstructExecutionSummary,
  recordToolExecution,
  wasFileReadInSession,
} from "../astack/execution-tracker.js";
import {
  detectWorkspaceContext,
  formatWorkspaceSecuritySummary,
  redactSecrets,
} from "../astack/gitops-devsecops.js";
import {
  advancePhase,
  ASTACK_ENTRY_TYPE,
  type AstackPhase,
  type AstackScope,
  type AstackState,
  createInitialAstackState,
  evaluateToolCallPolicy,
  formatAstackPromptSection,
  formatAstackStatusBar,
  formatAstackWidget,
  getAllowedPhases,
  reconstructAstackState,
  recordGateArtifact,
  setAstackScope,
  setAstackStrict,
  type TruthClaim,
} from "../astack/state.js";
import { createFptProvider, FPT_PROVIDER_ID } from "../providers/fpt.js";
import {
  createOpenCodeProvider,
  OPENCODE_GO_PROVIDER_ID,
  OPENCODE_PROVIDER_ID,
} from "../providers/opencode.js";
import { createAskQuestionTool } from "./ask-question.js";
import { createFaHeaderFactory } from "./header.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SKILLS_DIR = resolve(__dirname, "..", "..", "skills");

const VALID_SCOPES = ["full", "small", "qa"] as const;
const VALID_PHASES = ["frame", "recon", "contract", "design", "build", "verify"] as const;
const VALID_ACTIONS = [
  "status",
  "set_scope",
  "frame",
  "recon",
  "contract",
  "design",
  "build",
  "verify",
] as const;

const TruthClaimSchema = Type.Object({
  claim: Type.String(),
  evidence: Type.String(),
  status: StringEnum(["verified", "false", "unknown"] as const),
});

const AstackToolParams = Type.Object({
  action: StringEnum(VALID_ACTIONS),
  scope: Type.Optional(StringEnum(VALID_SCOPES)),
  goal: Type.Optional(Type.String({ description: "One-sentence goal (for frame)" })),
  observableBehavior: Type.Optional(Type.String({ description: "Observable behavior that changes (for frame)" })),
  unknowns: Type.Optional(Type.Array(Type.String(), { description: "Explicit list of unknowns (for frame)" })),
  claims: Type.Optional(Type.Array(TruthClaimSchema, { description: "Truth table claims with path:line or command evidence (for recon)" })),
  baselineCommand: Type.Optional(Type.String({ description: "Baseline test command (for recon)" })),
  baselineResult: Type.Optional(Type.String({ description: "Baseline test output summary (for recon)" })),
  skippedReason: Type.Optional(Type.String({ description: "One-line skip reason in small scope (for recon/design)" })),
  failingCheckCommand: Type.Optional(Type.String({ description: "Command proving the check fails before fix (for contract)" })),
  failingCheckOutput: Type.Optional(Type.String({ description: "Failing check output summary (for contract)" })),
  testPlanPath: Type.Optional(Type.String({ description: "Path to TEST_PLAN.md (for contract)" })),
  dataShapes: Type.Optional(Type.String({ description: "Named data shapes, types, and boundaries (for design)" })),
  patternRecord: Type.Optional(Type.String({ description: "Chosen pattern or 'no smell, no new abstraction' (for design)" })),
  securityReview: Type.Optional(
    Type.String({
      description:
        "DevSecOps threat & security surface review: authz, input validation, least privilege, secret handling, IaC blast radius, or 'no security surface' (for design)",
    }),
  ),
  stepsCompleted: Type.Optional(Type.Array(Type.String(), { description: "Completed red-green-refactor steps (for build)" })),
  testPlanResults: Type.Optional(Type.Array(Type.String(), { description: "Executed TEST_PLAN.md row summaries (for verify)" })),
  fullSuiteCommand: Type.Optional(Type.String({ description: "Full test suite command (for verify)" })),
  fullSuiteResult: Type.Optional(Type.String({ description: "Full test suite summary (for verify)" })),
  artifactCommand: Type.Optional(Type.String({ description: "Real artifact command run (for verify)" })),
  artifactResult: Type.Optional(Type.String({ description: "Real artifact output summary (for verify)" })),
  securityCheckCommand: Type.Optional(
    Type.String({ description: "Security/GitOps verification command run, e.g. git diff/secret/audit/IaC lint (for verify)" }),
  ),
  securityCheckResult: Type.Optional(
    Type.String({ description: "Security/GitOps verification result summary (for verify)" }),
  ),
  diffReviewed: Type.Optional(Type.Boolean({ description: "Whether git diff was reviewed (for verify)" })),
});

const SKILL_SLASH_COMMANDS = [
  {
    name: "grill-me",
    description: "Interview the user one question at a time until shared design understanding",
  },
  {
    name: "hallmark",
    description: "Design websites, landing pages, components, or app screens with Hallmark",
  },
  {
    name: "debug",
    description: "Run systematic root-cause debugging (repro -> isolate -> hypothesize -> minimal fix)",
  },
  {
    name: "refactor",
    description: "Perform a safe, behavior-preserving refactor with characterization tests",
  },
  {
    name: "review",
    description: "Review git diff with structured severity, correctness, security, and test findings",
  },
] as const;

export interface FaExtensionOptions {
  fptBaseUrl?: string;
  fptFetchFn?: typeof fetch;
  opencodeFetchFn?: typeof fetch;
  agentDir?: string;
  skillsDir?: string;
}

function isValidScope(value: unknown): value is AstackScope {
  return value === "full" || value === "small" || value === "qa";
}

function isValidPhase(value: unknown): value is AstackPhase {
  return (
    value === "frame" ||
    value === "recon" ||
    value === "contract" ||
    value === "design" ||
    value === "build" ||
    value === "verify"
  );
}

function nextPhaseAfterGate(state: AstackState, gate: AstackPhase): AstackPhase {
  const phases = getAllowedPhases(state.scope);
  const idx = phases.indexOf(gate);
  if (idx === -1 || idx + 1 >= phases.length) {
    return state.phase;
  }
  return phases[idx + 1] ?? state.phase;
}

function formatGateSummary(state: AstackState, executionSummary?: ExecutionSummary): string {
  const lines = [
    `scope=${state.scope} phase=${state.phase} strict=${state.strict}`,
    `allowed=${getAllowedPhases(state.scope).join(" -> ")}`,
  ];
  const g = state.gates;
  if (g.frame) lines.push(`- frame: ${g.frame.goal} (${g.frame.scope})`);
  if (g.recon) lines.push(`- recon: ${g.recon.claims.length} claim(s), baseline="${g.recon.baselineCommand}"`);
  if (g.contract) lines.push(`- contract: ${g.contract.testPlanPath}, check="${g.contract.failingCheckCommand}"`);
  if (g.design) {
    const secNote = g.design.securityReview ? ` | security: ${g.design.securityReview}` : "";
    lines.push(`- design: ${g.design.patternRecord}${secNote}`);
  }
  if (g.build) lines.push(`- build: ${g.build.stepsCompleted.length} step(s)`);
  if (g.verify) {
    const secCheck = g.verify.securityCheckCommand
      ? ` | security="${g.verify.securityCheckCommand}" -> ${g.verify.securityCheckResult ?? ""}`
      : "";
    lines.push(`- verify: suite="${g.verify.fullSuiteCommand}" -> ${g.verify.fullSuiteResult}${secCheck}`);
  }
  if (executionSummary) {
    lines.push(
      `evidence: ${executionSummary.commands.length} command(s), ${executionSummary.modifiedFiles.length} modified file(s), ${executionSummary.readFiles.length} read file(s)`,
    );
  }
  return lines.join("\n");
}

function collectMissingEvidence(
  summary: ExecutionSummary,
  claimedCommands: ReadonlyArray<string>,
  requireGitDiff = false,
): string[] {
  const missing: string[] = [];
  for (const cmd of claimedCommands) {
    const trimmed = cmd.trim();
    if (!trimmed) continue;
    if (!findMatchingCommand(summary, trimmed).matched) {
      missing.push(`command not executed in session: "${trimmed}"`);
    }
  }
  if (requireGitDiff && summary.modifiedFiles.length > 0 && !hasGitDiffBeenRun(summary)) {
    missing.push("`git diff` was not executed after modifying files");
  }
  return missing;
}

function extractTextContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

export function createFaExtension(options: FaExtensionOptions = {}): ExtensionFactory {
  const skillsDir = options.skillsDir ?? DEFAULT_SKILLS_DIR;

  return function faExtension(pi: ExtensionAPI): void {
    let state = createInitialAstackState(false);
    let executionSummary = createExecutionSummary();

    pi.registerFlag("strict", {
      description: "Enforce astack phase gates by blocking edit/write before Contract",
      type: "boolean",
      default: false,
    });

    pi.registerFlag("scope", {
      description: "Initial astack workflow scope: full, small, or qa",
      type: "string",
      default: "full",
    });

    pi.registerProvider(
      createFptProvider({
        baseUrl: options.fptBaseUrl,
        fetchFn: options.fptFetchFn,
      }),
    );

    pi.registerProvider(
      createOpenCodeProvider(OPENCODE_PROVIDER_ID, {
        agentDir: options.agentDir,
        fetchFn: options.opencodeFetchFn,
      }),
    );

    pi.registerProvider(
      createOpenCodeProvider(OPENCODE_GO_PROVIDER_ID, {
        agentDir: options.agentDir,
        fetchFn: options.opencodeFetchFn,
      }),
    );

    pi.on("resources_discover", () => {
      if (!existsSync(skillsDir)) {
        return {};
      }
      return {
        skillPaths: [skillsDir],
      };
    });

    function syncUi(ctx: ExtensionContext): void {
      if (!ctx.hasUI) return;
      ctx.ui.setStatus("fa-astack", formatAstackStatusBar(state));
      ctx.ui.setWidget("fa-astack", formatAstackWidget(state));
    }

    function persistAndSync(ctx: ExtensionContext): void {
      pi.appendEntry(ASTACK_ENTRY_TYPE, state);
      syncUi(ctx);
    }

    function persistExecution(): void {
      pi.appendEntry(EXECUTION_ENTRY_TYPE, executionSummary);
    }

    function restoreFromSession(ctx: ExtensionContext): void {
      const branch = ctx.sessionManager.getBranch() as Array<{ type: string; customType?: string; data?: unknown }>;
      const hasSaved = branch.some((e) => e.type === "custom" && e.customType === ASTACK_ENTRY_TYPE);
      const strictFlag = pi.getFlag("strict") === true;
      const scopeFlag = pi.getFlag("scope");

      state = reconstructAstackState(branch, strictFlag);
      executionSummary = reconstructExecutionSummary(branch);
      if (!hasSaved) {
        if (strictFlag) state = setAstackStrict(state, true);
        if (isValidScope(scopeFlag)) state = setAstackScope(state, scopeFlag);
      }
      syncUi(ctx);
    }

    pi.on("session_start", async (_event, ctx) => {
      restoreFromSession(ctx);
      if (ctx.mode === "tui" && typeof ctx.ui?.setHeader === "function") {
        ctx.ui.setHeader(createFaHeaderFactory());
      }
      if (process.env.PI_OFFLINE === undefined && ctx.modelRegistry && typeof ctx.modelRegistry.getAll === "function") {
        const availableProviders = new Set(ctx.modelRegistry.getAll().map((m) => m.provider));
        const providersToRefresh: string[] = [];
        if (!availableProviders.has(FPT_PROVIDER_ID)) providersToRefresh.push(FPT_PROVIDER_ID);
        if (availableProviders.has(OPENCODE_PROVIDER_ID)) providersToRefresh.push(OPENCODE_PROVIDER_ID);
        if (availableProviders.has(OPENCODE_GO_PROVIDER_ID)) providersToRefresh.push(OPENCODE_GO_PROVIDER_ID);
        if (providersToRefresh.length > 0) {
          void ctx.modelRegistry.refresh({ providers: providersToRefresh, allowNetwork: true }).catch(() => {});
        }
      }
    });

    pi.on("session_tree", async (_event, ctx) => {
      restoreFromSession(ctx);
    });

    pi.on("session_compact", async () => {
      pi.appendEntry(ASTACK_ENTRY_TYPE, state);
      persistExecution();
    });

    pi.on("before_agent_start", async (event, ctx) => {
      const workspaceContext = detectWorkspaceContext(ctx.cwd);
      const sessionContext = formatSessionExecutionContext(executionSummary);
      event.systemPromptOptions.sections.astack_workflow = formatAstackPromptSection(
        state,
        workspaceContext,
        sessionContext,
      );
    });

    pi.on("before_provider_request", (event, ctx) => {
      if (ctx.model?.provider !== FPT_PROVIDER_ID) return;
      if (typeof event.payload === "object" && event.payload !== null && "provider" in event.payload) {
        const copy = { ...(event.payload as Record<string, unknown>) };
        if (typeof copy.provider === "object" && copy.provider !== null && Object.keys(copy.provider).length === 0) {
          delete copy.provider;
          return copy;
        }
      }
      return undefined;
    });

    pi.on("tool_call", async (event, ctx) => {
      const workspaceContext = detectWorkspaceContext(ctx.cwd);
      const decision = evaluateToolCallPolicy(
        state,
        event.toolName,
        event.input as Record<string, unknown>,
        ctx.cwd,
        workspaceContext,
      );
      if (!decision.allowed) {
        return {
          block: true,
          reason: decision.reason,
        };
      }
      if (decision.warning && ctx.hasUI) {
        ctx.ui.notify(decision.warning, "warning");
      }
      if ((event.toolName === "edit" || event.toolName === "write") && ctx.hasUI) {
        const rawPath = typeof (event.input as Record<string, unknown>).path === "string"
          ? String((event.input as Record<string, unknown>).path)
          : "";
        if (rawPath && existsSync(resolve(ctx.cwd, rawPath)) && !wasFileReadInSession(executionSummary, rawPath, ctx.cwd)) {
          ctx.ui.notify(`Coding discipline: editing existing file "${rawPath}" before reading it in this session.`, "warning");
        }
      }
      return undefined;
    });

    pi.on("tool_result", async (event, ctx) => {
      const input = (event.input ?? {}) as Record<string, unknown>;
      const rawText = extractTextContent(event.content);
      executionSummary = recordToolExecution(
        executionSummary,
        event.toolName,
        input,
        rawText,
        event.isError === true,
        ctx.cwd,
      );
      if (
        event.toolName === "read" ||
        event.toolName === "write" ||
        event.toolName === "edit" ||
        event.toolName === "bash" ||
        event.toolName === "powershell"
      ) {
        persistExecution();
      }

      if (
        (event.toolName === "bash" || event.toolName === "powershell" || event.toolName === "read") &&
        Array.isArray(event.content)
      ) {
        let totalRedacted = 0;
        const nextContent = event.content.map((part) => {
          if (part.type !== "text") return part;
          const redacted = redactSecrets(part.text);
          totalRedacted += redacted.redactedCount;
          return redacted.redactedCount > 0 ? { ...part, text: redacted.text } : part;
        });
        if (totalRedacted > 0) {
          if (ctx.hasUI) {
            ctx.ui.notify(`DevSecOps guardrail: redacted ${totalRedacted} secret pattern(s) from ${event.toolName} output.`, "warning");
          }
          return {
            content: nextContent,
            ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
          };
        }
      }
      return undefined;
    });

    pi.on("input", async (event) => {
      const trimmed = event.text.trim();
      for (const cmd of SKILL_SLASH_COMMANDS) {
        const match = new RegExp(`^\\/${cmd.name}(?:\\s+([\\s\\S]*))?$`).exec(trimmed);
        if (!match) continue;
        const topic = match[1]?.trim();
        return {
          action: "transform",
          text: topic ? `/skill:${cmd.name} ${topic}` : `/skill:${cmd.name}`,
          ...(event.images ? { images: event.images } : {}),
        };
      }
      return { action: "continue" };
    });

    pi.registerTool(createAskQuestionTool());

    pi.registerTool({
      name: "astack",
      label: "astack workflow",
      description:
        "Record astack phase gate artifacts and advance through Frame -> Recon -> Contract -> Design -> Build -> Verify.",
      promptSnippet: "astack: Record Frame/Recon/Contract/Design/Build/Verify gate artifacts and track workflow phase",
      promptGuidelines: [
        "Always start by calling `astack` with action='frame' to set scope (full, small, or qa), goal, observableBehavior, and unknowns.",
        "Record each phase gate with the `astack` tool before advancing to the next phase.",
      ],
      parameters: AstackToolParams,
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        switch (params.action) {
          case "status": {
            return {
              content: [{ type: "text", text: formatGateSummary(state, executionSummary) }],
              details: { state, executionSummary },
            };
          }

          case "set_scope": {
            if (!params.scope || !isValidScope(params.scope)) {
              return {
                content: [{ type: "text", text: "set_scope requires scope: 'full' | 'small' | 'qa'." }],
                isError: true,
                details: { state },
              };
            }
            state = setAstackScope(state, params.scope);
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Scope set to "${state.scope}" (phase=${state.phase}).` }],
              details: { state },
            };
          }

          case "frame": {
            if (!params.goal?.trim() || !params.observableBehavior?.trim()) {
              return {
                content: [{ type: "text", text: "frame requires non-empty goal and observableBehavior." }],
                isError: true,
                details: { state },
              };
            }
            const scope: AstackScope = isValidScope(params.scope) ? params.scope : state.scope;
            state = recordGateArtifact(state, "frame", {
              goal: params.goal.trim(),
              observableBehavior: params.observableBehavior.trim(),
              unknowns: params.unknowns ?? [],
              scope,
            });
            const next = nextPhaseAfterGate(state, "frame");
            const adv = advancePhase(state, next);
            if (adv.ok) state = adv.state;
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Frame gate recorded. Active phase: ${state.phase} (scope=${state.scope}).` }],
              details: { state },
            };
          }

          case "recon": {
            const rawClaims = Array.isArray(params.claims) ? params.claims : [];
            const claims: TruthClaim[] = rawClaims
              .filter((c) => typeof c.claim === "string" && typeof c.evidence === "string")
              .map((c) => ({
                claim: c.claim,
                evidence: c.evidence,
                status:
                  c.status === "verified" || c.status === "false" || c.status === "unknown"
                    ? c.status
                    : "unknown",
              }));
            const hasBaseline = Boolean(params.baselineCommand?.trim() && params.baselineResult?.trim());
            const hasSkip = state.scope === "small" && Boolean(params.skippedReason?.trim());
            if (!hasSkip && (claims.length === 0 || !hasBaseline)) {
              return {
                content: [
                  {
                    type: "text",
                    text: "recon requires non-empty claims, baselineCommand, and baselineResult (or skippedReason in small scope).",
                  },
                ],
                isError: true,
                details: { state },
              };
            }
            let evidenceWarning = "";
            if (!hasSkip) {
              const missing = collectMissingEvidence(executionSummary, [params.baselineCommand!.trim()]);
              if (missing.length > 0) {
                if (state.strict) {
                  return {
                    content: [
                      {
                        type: "text",
                        text: `recon blocked in strict mode — unverified evidence: ${missing.join("; ")}. Run the command first via bash/powershell.`,
                      },
                    ],
                    isError: true,
                    details: { state, missing },
                  };
                }
                evidenceWarning = ` Warning: ${missing.join("; ")}.`;
              }
            }
            state = recordGateArtifact(state, "recon", {
              claims,
              baselineCommand: params.baselineCommand?.trim() ?? "skipped",
              baselineResult: params.baselineResult?.trim() ?? params.skippedReason?.trim() ?? "skipped",
              skippedReason: params.skippedReason?.trim(),
            });
            const next = nextPhaseAfterGate(state, "recon");
            const adv = advancePhase(state, next);
            if (adv.ok) state = adv.state;
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Recon gate recorded. Active phase: ${state.phase}.${evidenceWarning}` }],
              details: { state },
            };
          }

          case "contract": {
            if (!params.failingCheckCommand?.trim() || !params.failingCheckOutput?.trim()) {
              return {
                content: [{ type: "text", text: "contract requires failingCheckCommand and failingCheckOutput." }],
                isError: true,
                details: { state },
              };
            }
            let evidenceWarning = "";
            const missing = collectMissingEvidence(executionSummary, [params.failingCheckCommand.trim()]);
            if (missing.length > 0) {
              if (state.strict) {
                return {
                  content: [
                    {
                      type: "text",
                      text: `contract blocked in strict mode — unverified evidence: ${missing.join("; ")}. Run the failing check first via bash/powershell.`,
                    },
                  ],
                  isError: true,
                  details: { state, missing },
                };
              }
              evidenceWarning = ` Warning: ${missing.join("; ")}.`;
            }
            state = recordGateArtifact(state, "contract", {
              failingCheckCommand: params.failingCheckCommand.trim(),
              failingCheckOutput: params.failingCheckOutput.trim(),
              testPlanPath: params.testPlanPath?.trim() || "TEST_PLAN.md",
            });
            const next = nextPhaseAfterGate(state, "contract");
            const adv = advancePhase(state, next);
            if (adv.ok) state = adv.state;
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Contract gate recorded. Active phase: ${state.phase}.${evidenceWarning}` }],
              details: { state },
            };
          }

          case "design": {
            const hasDesign = Boolean(
              params.dataShapes?.trim() && params.patternRecord?.trim() && params.securityReview?.trim(),
            );
            const hasSkip = state.scope === "small" && Boolean(params.skippedReason?.trim());
            if (!hasSkip && !hasDesign) {
              return {
                content: [
                  {
                    type: "text",
                    text: "design requires dataShapes, patternRecord, and securityReview (or skippedReason in small scope).",
                  },
                ],
                isError: true,
                details: { state },
              };
            }
            state = recordGateArtifact(state, "design", {
              dataShapes: params.dataShapes?.trim() ?? "skipped",
              patternRecord: params.patternRecord?.trim() ?? params.skippedReason?.trim() ?? "no smell, no new abstraction",
              securityReview: params.securityReview?.trim() ?? params.skippedReason?.trim() ?? "skipped in small scope",
              skippedReason: params.skippedReason?.trim(),
            });
            const next = nextPhaseAfterGate(state, "design");
            const adv = advancePhase(state, next);
            if (adv.ok) state = adv.state;
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Design gate recorded. Active phase: ${state.phase}.` }],
              details: { state },
            };
          }

          case "build": {
            if (!params.stepsCompleted || params.stepsCompleted.length === 0) {
              return {
                content: [{ type: "text", text: "build requires non-empty stepsCompleted." }],
                isError: true,
                details: { state },
              };
            }
            state = recordGateArtifact(state, "build", {
              stepsCompleted: params.stepsCompleted,
            });
            const next = nextPhaseAfterGate(state, "build");
            const adv = advancePhase(state, next);
            if (adv.ok) state = adv.state;
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Build gate recorded. Active phase: ${state.phase}.` }],
              details: { state },
            };
          }

          case "verify": {
            if (
              !params.fullSuiteCommand?.trim() ||
              !params.fullSuiteResult?.trim() ||
              !params.artifactCommand?.trim() ||
              !params.artifactResult?.trim() ||
              !params.securityCheckCommand?.trim() ||
              !params.securityCheckResult?.trim() ||
              params.diffReviewed !== true
            ) {
              return {
                content: [
                  {
                    type: "text",
                    text: "verify requires fullSuiteCommand, fullSuiteResult, artifactCommand, artifactResult, securityCheckCommand, securityCheckResult, and diffReviewed=true.",
                  },
                ],
                isError: true,
                details: { state },
              };
            }
            let evidenceWarning = "";
            const missing = collectMissingEvidence(
              executionSummary,
              [
                params.fullSuiteCommand.trim(),
                params.artifactCommand.trim(),
                params.securityCheckCommand.trim(),
              ],
              true,
            );
            if (missing.length > 0) {
              if (state.strict) {
                return {
                  content: [
                    {
                      type: "text",
                      text: `verify blocked in strict mode — unverified evidence: ${missing.join("; ")}. Execute these checks via bash/powershell before completing Verify.`,
                    },
                  ],
                  isError: true,
                  details: { state, missing },
                };
              }
              evidenceWarning = ` Warning: ${missing.join("; ")}.`;
            }
            state = recordGateArtifact(state, "verify", {
              testPlanResults: params.testPlanResults ?? [],
              fullSuiteCommand: params.fullSuiteCommand.trim(),
              fullSuiteResult: params.fullSuiteResult.trim(),
              artifactCommand: params.artifactCommand.trim(),
              artifactResult: params.artifactResult.trim(),
              securityCheckCommand: params.securityCheckCommand.trim(),
              securityCheckResult: params.securityCheckResult.trim(),
              diffReviewed: true,
            });
            persistAndSync(ctx);
            return {
              content: [{ type: "text", text: `Verify gate recorded. All astack gates complete.${evidenceWarning}` }],
              details: { state },
            };
          }

          default: {
            return {
              content: [
                {
                  type: "text",
                  text: `Unknown astack action "${String(params.action)}". Expected one of: ${VALID_ACTIONS.join(", ")}.`,
                },
              ],
              isError: true,
              details: { state },
            };
          }
        }
      },
    });

    pi.registerCommand("phase", {
      description: "Show or advance current astack phase (/phase [frame|recon|contract|design|build|verify])",
      handler: async (args, ctx) => {
        const trimmed = args.trim();
        if (!trimmed) {
          ctx.ui.notify(
            `Phase: ${state.phase} | Scope: ${state.scope} | Strict: ${state.strict ? "on" : "off"}`,
            "info",
          );
          return;
        }
        if (!isValidPhase(trimmed)) {
          ctx.ui.notify(`Invalid phase "${trimmed}". Valid: ${VALID_PHASES.join(", ")}`, "warning");
          return;
        }
        const res = advancePhase(state, trimmed);
        if (!res.ok) {
          ctx.ui.notify(res.reason, "warning");
          return;
        }
        state = res.state;
        persistAndSync(ctx);
        ctx.ui.notify(`Advanced to phase: ${state.phase}`, "info");
      },
    });

    pi.registerCommand("gate", {
      description: "Show recorded astack gate artifacts",
      handler: async (_args, ctx) => {
        ctx.ui.notify(formatGateSummary(state, executionSummary), "info");
      },
    });

    pi.registerCommand("strict", {
      description: "Toggle or set astack strict write-gating (/strict [on|off])",
      handler: async (args, ctx) => {
        const trimmed = args.trim().toLowerCase();
        let nextStrict = !state.strict;
        if (trimmed === "on" || trimmed === "true" || trimmed === "1") nextStrict = true;
        else if (trimmed === "off" || trimmed === "false" || trimmed === "0") nextStrict = false;
        state = setAstackStrict(state, nextStrict);
        persistAndSync(ctx);
        ctx.ui.notify(`astack strict mode: ${state.strict ? "ON" : "OFF"}`, "info");
      },
    });

    pi.registerCommand("scope", {
      description: "Set astack workflow scope (/scope [full|small|qa])",
      handler: async (args, ctx) => {
        const trimmed = args.trim().toLowerCase();
        if (!isValidScope(trimmed)) {
          ctx.ui.notify(`Current scope: ${state.scope}. Usage: /scope [full|small|qa]`, "info");
          return;
        }
        state = setAstackScope(state, trimmed);
        persistAndSync(ctx);
        ctx.ui.notify(`astack scope set to "${state.scope}" (phase=${state.phase})`, "info");
      },
    });

    pi.registerCommand("gitops", {
      description: "Show detected GitOps/DevSecOps context, branch status, ecosystems, and available scanners",
      handler: async (_args, ctx) => {
        const workspaceContext = detectWorkspaceContext(ctx.cwd);
        ctx.ui.notify(formatWorkspaceSecuritySummary(workspaceContext), "info");
      },
    });

    for (const cmd of SKILL_SLASH_COMMANDS) {
      pi.registerCommand(cmd.name, {
        description: cmd.description,
        handler: async (args, ctx) => {
          const topic = args.trim();
          const prompt = topic ? `/skill:${cmd.name} ${topic}` : `/skill:${cmd.name}`;
          if (ctx.isIdle()) {
            pi.sendUserMessage(prompt, { expandPromptTemplates: true });
          } else {
            pi.sendUserMessage(prompt, { deliverAs: "followUp", expandPromptTemplates: true });
          }
        },
      });
    }
  };
}

export default createFaExtension();
