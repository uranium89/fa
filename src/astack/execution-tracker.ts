import { isAbsolute, relative, resolve } from "node:path";
import { redactSecrets } from "./gitops-devsecops.js";
import type { SessionBranchEntry } from "./state.js";

export const EXECUTION_ENTRY_TYPE = "fa:execution-summary";

const MAX_TRACKED_FILES = 100;
const MAX_TRACKED_COMMANDS = 40;
const MAX_OUTPUT_SNIPPET = 240;

export interface ExecutedCommandRecord {
  toolName: "bash" | "powershell";
  command: string;
  isError: boolean;
  outputSnippet: string;
  timestamp: string;
}

export interface ExecutionSummary {
  readFiles: string[];
  modifiedFiles: string[];
  commands: ExecutedCommandRecord[];
}

export type CommandMatchResult =
  | { matched: true; record: ExecutedCommandRecord }
  | { matched: false };

export function createExecutionSummary(): ExecutionSummary {
  return {
    readFiles: [],
    modifiedFiles: [],
    commands: [],
  };
}

function normalizePath(rawPath: string, cwd: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  const resolved = resolve(cwd, trimmed);
  const rel = relative(cwd, resolved).replace(/\\/g, "/");
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    return trimmed.replace(/\\/g, "/");
  }
  return rel;
}

function appendUniqueBounded(list: readonly string[], item: string, limit: number): string[] {
  if (!item) return [...list];
  const filtered = list.filter((entry) => entry !== item);
  filtered.push(item);
  if (filtered.length > limit) {
    return filtered.slice(filtered.length - limit);
  }
  return filtered;
}

export function normalizeCommand(command: string): string {
  return command.trim().replace(/\s+/g, " ");
}

function splitChainedSegments(command: string): string[] {
  return command
    .split(/(?:&&|\|\||;|\||\n)/)
    .map((part) => normalizeCommand(part))
    .filter(Boolean);
}

function makeSnippet(text: string): string {
  const redacted = redactSecrets(text).text;
  const compact = redacted.replace(/\s+/g, " ").trim();
  if (compact.length <= MAX_OUTPUT_SNIPPET) return compact;
  return `${compact.slice(0, MAX_OUTPUT_SNIPPET - 3)}...`;
}

/**
 * Record a completed tool execution into the bounded, secret-redacted session summary.
 */
export function recordToolExecution(
  summary: ExecutionSummary,
  toolName: string,
  input: Record<string, unknown>,
  outputText: string,
  isError: boolean,
  cwd: string,
): ExecutionSummary {
  if (toolName === "read") {
    const rawPath = typeof input.path === "string" ? input.path : "";
    const normalized = normalizePath(rawPath, cwd);
    if (!normalized) return summary;
    return {
      ...summary,
      readFiles: appendUniqueBounded(summary.readFiles, normalized, MAX_TRACKED_FILES),
    };
  }

  if (toolName === "write" || toolName === "edit") {
    if (isError) return summary;
    const rawPath = typeof input.path === "string" ? input.path : "";
    const normalized = normalizePath(rawPath, cwd);
    if (!normalized) return summary;
    return {
      ...summary,
      modifiedFiles: appendUniqueBounded(summary.modifiedFiles, normalized, MAX_TRACKED_FILES),
    };
  }

  if (toolName === "bash" || toolName === "powershell") {
    const rawCommand = typeof input.command === "string" ? input.command : "";
    const normalized = normalizeCommand(redactSecrets(rawCommand).text);
    if (!normalized) return summary;
    const record: ExecutedCommandRecord = {
      toolName,
      command: normalized,
      isError,
      outputSnippet: makeSnippet(outputText),
      timestamp: new Date().toISOString(),
    };
    const nextCommands = [...summary.commands, record];
    if (nextCommands.length > MAX_TRACKED_COMMANDS) {
      nextCommands.splice(0, nextCommands.length - MAX_TRACKED_COMMANDS);
    }
    return {
      ...summary,
      commands: nextCommands,
    };
  }

  return summary;
}

/**
 * Check whether a claimed command matches an executed command (or one of its chained segments)
 * in the current session, preferring the most recent matching run.
 */
export function findMatchingCommand(
  summary: ExecutionSummary,
  claimedCommand: string,
): CommandMatchResult {
  const target = normalizeCommand(claimedCommand);
  if (!target) return { matched: false };

  const targetSegments = splitChainedSegments(target);

  for (let i = summary.commands.length - 1; i >= 0; i--) {
    const record = summary.commands[i];
    if (!record) continue;
    const executed = normalizeCommand(record.command);
    if (executed === target) {
      return { matched: true, record };
    }
    const execSegments = splitChainedSegments(executed);
    if (targetSegments.length > 0 && targetSegments.every((seg) => execSegments.includes(seg))) {
      return { matched: true, record };
    }
  }

  return { matched: false };
}

/** Check whether `git diff` was executed at least once during the session. */
export function hasGitDiffBeenRun(summary: ExecutionSummary): boolean {
  for (let i = summary.commands.length - 1; i >= 0; i--) {
    const record = summary.commands[i];
    if (!record) continue;
    const segments = splitChainedSegments(record.command);
    if (segments.some((seg) => /\bgit\s+(?:-\S+\s+)*diff\b/.test(seg) && !/--help\b/.test(seg))) {
      return true;
    }
  }
  return false;
}

/** Check whether a file path was already read in the current session. */
export function wasFileReadInSession(summary: ExecutionSummary, rawPath: string, cwd: string): boolean {
  const normalized = normalizePath(rawPath, cwd);
  return normalized ? summary.readFiles.includes(normalized) : false;
}

function isExecutionSummary(value: unknown): value is ExecutionSummary {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<ExecutionSummary>;
  return (
    Array.isArray(candidate.readFiles) &&
    Array.isArray(candidate.modifiedFiles) &&
    Array.isArray(candidate.commands)
  );
}

/** Restore the latest persisted execution summary from session branch entries. */
export function reconstructExecutionSummary(branchEntries: readonly SessionBranchEntry[]): ExecutionSummary {
  for (let i = branchEntries.length - 1; i >= 0; i--) {
    const entry = branchEntries[i];
    if (entry?.type === "custom" && entry.customType === EXECUTION_ENTRY_TYPE && isExecutionSummary(entry.data)) {
      return entry.data;
    }
  }
  return createExecutionSummary();
}

/** Format a compact, redacted execution summary for system-prompt continuity after edits or compaction. */
export function formatSessionExecutionContext(summary: ExecutionSummary): string | undefined {
  const parts: string[] = [];
  if (summary.modifiedFiles.length > 0) {
    const recentFiles = summary.modifiedFiles.slice(-8).join(", ");
    const extra = summary.modifiedFiles.length > 8 ? ` (+${summary.modifiedFiles.length - 8} more)` : "";
    parts.push(`Modified this session: ${recentFiles}${extra}`);
  }
  if (summary.commands.length > 0) {
    const recentCmds = summary.commands
      .slice(-5)
      .map((cmd) => `\`${cmd.command}\` (${cmd.isError ? "error" : "ok"})`)
      .join(", ");
    parts.push(`Recent commands: ${recentCmds}`);
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}
