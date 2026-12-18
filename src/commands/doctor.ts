import { accessSync, constants, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { detectWorkspaceContext, formatWorkspaceSecuritySummary } from "../astack/gitops-devsecops.js";
import { readJsonObjectSafe } from "../config/agent-dir.js";
import { readFaVersion } from "../config/version.js";
import { readOpenCodeStoredCredential } from "../providers/opencode.js";

/** Minimum Node.js version supported by fa (mirrors package.json engines). */
export const MIN_NODE_VERSION = "22.19.0";

export type DoctorStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  id: "runtime" | "agent-dir" | "credentials" | "workspace";
  title: string;
  status: DoctorStatus;
  detail: string;
  hint?: string;
}

export interface DoctorReport {
  version: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  checks: DoctorCheck[];
  summary: { ok: number; warn: number; fail: number };
}

export interface RunDoctorOptions {
  agentDir: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  nodeVersion?: string;
  pathEnv?: string;
  version?: string;
  now?: number;
  json?: boolean;
  write?: (line: string) => void;
}

function parseVersion(raw: string): [number, number, number] {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (!match) return [0, 0, 0];
  return [Number(match[1] ?? 0), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

/** Compare two semver-ish version strings; returns <0, 0, or >0. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function runtimeCheck(nodeVersion: string): DoctorCheck {
  const normalized = nodeVersion.replace(/^v/, "");
  const supported = compareVersions(normalized, MIN_NODE_VERSION) >= 0;
  const check: DoctorCheck = {
    id: "runtime",
    title: "Runtime",
    status: supported ? "ok" : "fail",
    detail: `Node v${normalized} (requires >=${MIN_NODE_VERSION})`,
  };
  if (!supported) check.hint = `Upgrade Node.js to ${MIN_NODE_VERSION} or newer`;
  return check;
}

function agentDirCheck(agentDir: string, platform: NodeJS.Platform): DoctorCheck {
  const check: DoctorCheck = { id: "agent-dir", title: "Agent dir", status: "ok", detail: agentDir };

  if (!existsSync(agentDir)) {
    check.status = "warn";
    check.detail = `${agentDir} (not initialized; fa will create it)`;
    check.hint = "Run `fa auth login fpt` or `/login` to store credentials";
    return check;
  }

  try {
    accessSync(agentDir, constants.W_OK);
  } catch {
    check.status = "warn";
    check.detail = `${agentDir} (not writable)`;
    check.hint = "Fix directory permissions or set FA_CODING_AGENT_DIR";
    return check;
  }

  const authPath = join(agentDir, "auth.json");
  if (platform !== "win32" && existsSync(authPath)) {
    try {
      const mode = statSync(authPath).mode & 0o777;
      if ((mode & 0o077) !== 0) {
        check.status = "warn";
        check.detail = `${agentDir} (auth.json permissions ${mode.toString(8)}; expected 600)`;
        check.hint = `chmod 600 ${authPath}`;
      }
    } catch {
      // Permission inspection is best-effort.
    }
  }

  return check;
}

function hasStoredCredential(entry: unknown): boolean {
  if (typeof entry !== "object" || entry === null) return false;
  const candidate = entry as { type?: unknown; key?: unknown; access?: unknown };
  if (candidate.type === "api_key") {
    return typeof candidate.key === "string" && candidate.key.trim().length > 0;
  }
  return typeof candidate.access === "string" && candidate.access.trim().length > 0;
}

function credentialsCheck(agentDir: string, env: NodeJS.ProcessEnv, now: number): DoctorCheck {
  const authPath = join(agentDir, "auth.json");
  const authData = readJsonObjectSafe(authPath);
  const providers: string[] = [];

  if (env.FPT_API_KEY?.trim()) {
    providers.push("fpt (env)");
  } else if (hasStoredCredential(authData.fpt)) {
    providers.push("fpt (stored)");
  }

  if (env.OPENCODE_API_KEY?.trim()) {
    providers.push("opencode (env)");
  } else {
    const stored = readOpenCodeStoredCredential(authPath);
    if (stored) {
      if (stored.credential.type === "oauth") {
        const expires = typeof stored.credential.expires === "number" ? stored.credential.expires : 0;
        providers.push(`${stored.providerId} (${expires <= now ? "expired" : "account"})`);
      } else {
        providers.push(`${stored.providerId} (stored)`);
      }
    }
  }

  const settings = readJsonObjectSafe(join(agentDir, "settings.json"));
  const defaultProvider = typeof settings.defaultProvider === "string" ? settings.defaultProvider : undefined;
  const defaultModel = typeof settings.defaultModel === "string" ? settings.defaultModel : undefined;
  if (defaultProvider) {
    providers.push(`default ${defaultProvider}${defaultModel ? `/${defaultModel}` : ""}`);
  }

  const usable = providers.some((entry) => !entry.endsWith("(expired)"));
  const check: DoctorCheck = {
    id: "credentials",
    title: "Credentials",
    status: usable ? "ok" : "warn",
    detail: providers.length > 0 ? providers.join(", ") : "no provider credentials found",
  };
  if (!usable) check.hint = "Run `fa auth login fpt` or `fa auth login opencode`";
  return check;
}

function workspaceCheck(cwd: string, pathEnv: string): DoctorCheck {
  const context = detectWorkspaceContext(cwd, pathEnv);
  const check: DoctorCheck = {
    id: "workspace",
    title: "Workspace",
    status: "ok",
    detail: formatWorkspaceSecuritySummary(context),
  };
  if (context.isGitRepo && context.isProtectedBranch) {
    check.status = "warn";
    check.hint = "Create a feature branch before editing; fa blocks direct pushes to protected branches";
  }
  return check;
}

/** Collect all diagnostics into a redacted report (never includes credential values). */
export function buildDoctorReport(options: RunDoctorOptions): DoctorReport {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const nodeVersion = options.nodeVersion ?? process.versions.node;
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  const checks: DoctorCheck[] = [
    runtimeCheck(nodeVersion),
    agentDirCheck(options.agentDir, platform),
    credentialsCheck(options.agentDir, env, options.now ?? Date.now()),
    workspaceCheck(cwd, options.pathEnv ?? env.PATH ?? ""),
  ];

  const summary: DoctorReport["summary"] = { ok: 0, warn: 0, fail: 0 };
  for (const check of checks) summary[check.status] += 1;

  return {
    version: options.version ?? readFaVersion(),
    platform,
    arch,
    nodeVersion: nodeVersion.replace(/^v/, ""),
    checks,
    summary,
  };
}

const STATUS_SYMBOL: Record<DoctorStatus, string> = { ok: "✓", warn: "!", fail: "✗" };

export function formatDoctorReport(report: DoctorReport): string {
  const lines = [
    `fa doctor ${report.version} (${report.platform} ${report.arch}, node v${report.nodeVersion})`,
    "",
  ];
  for (const check of report.checks) {
    lines.push(`${STATUS_SYMBOL[check.status]} ${check.title.padEnd(12)} ${check.detail}`);
    if (check.hint) lines.push(`${" ".repeat(14)}hint: ${check.hint}`);
  }
  lines.push("");
  lines.push(
    `${report.checks.length} checks: ${report.summary.ok} ok, ${report.summary.warn} warning${
      report.summary.warn === 1 ? "" : "s"
    }, ${report.summary.fail} failed`,
  );
  return lines.join("\n");
}

/** Run diagnostics, print the report, and return the process exit code (1 only on failures). */
export function runDoctor(options: RunDoctorOptions): number {
  const report = buildDoctorReport(options);
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  write(options.json ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
  return report.summary.fail > 0 ? 1 : 0;
}
