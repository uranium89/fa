import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, delimiter, isAbsolute, join, relative, resolve } from "node:path";

export interface WorkspaceSecurityContext {
  isGitRepo: boolean;
  branch?: string;
  isProtectedBranch: boolean;
  isGitOpsRepo: boolean;
  ecosystems: string[];
  availableScanners: string[];
}

export type SecurityPolicyDecision =
  | { allowed: true; warning?: string }
  | { allowed: false; reason: string };

const PROTECTED_BRANCHES = new Set(["main", "master", "production", "prod"]);

const SAFE_ENV_TEMPLATE_NAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
  ".env.schema",
]);

const SENSITIVE_EXACT_NAMES = new Set([
  ".npmrc",
  ".pypirc",
  ".netrc",
  "credentials.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
]);

const KNOWN_SCANNERS = [
  "gitleaks",
  "trivy",
  "semgrep",
  "kubeconform",
  "helm",
  "terraform",
  "tofu",
  "actionlint",
  "govulncheck",
  "pip-audit",
] as const;

const SECRET_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: "private key block",
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    label: "AWS access key ID",
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    label: "GitHub personal access token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/,
  },
  {
    label: "GitHub fine-grained token",
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  },
  {
    label: "Slack token",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  },
  {
    label: "provider live/API secret key",
    regex: /\bsk-(?:live|ant)-[A-Za-z0-9_-]{16,}\b/,
  },
  {
    label: "Google API key",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
];

const KUBECTL_MUTATING_SUBCOMMANDS = new Set([
  "apply",
  "create",
  "replace",
  "patch",
  "delete",
  "edit",
  "scale",
  "set",
  "rollout",
  "autoscale",
  "cordon",
  "drain",
  "taint",
  "label",
  "annotate",
]);

const HELM_MUTATING_SUBCOMMANDS = new Set(["install", "upgrade", "uninstall", "delete", "rollback"]);
const TERRAFORM_MUTATING_SUBCOMMANDS = new Set(["apply", "destroy", "import", "taint", "untaint"]);
const FILE_READ_COMMANDS = new Set(["cat", "head", "tail", "less", "more", "sed", "awk", "base64"]);
const GIT_GLOBAL_VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);

function readGitBranch(cwd: string): { isGitRepo: boolean; branch?: string } {
  const gitPath = join(cwd, ".git");
  if (!existsSync(gitPath)) {
    return { isGitRepo: false };
  }

  const headPath = join(gitPath, "HEAD");
  if (!existsSync(headPath)) {
    return { isGitRepo: true };
  }

  try {
    const headContent = readFileSync(headPath, "utf8").trim();
    const refPrefix = "ref: refs/heads/";
    if (headContent.startsWith(refPrefix)) {
      return {
        isGitRepo: true,
        branch: headContent.slice(refPrefix.length).trim(),
      };
    }
    return { isGitRepo: true };
  } catch {
    return { isGitRepo: true };
  }
}

function findInstalledScanners(pathEnv: string): string[] {
  if (!pathEnv.trim()) return [];
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  const found = new Set<string>();
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];

  for (const scanner of KNOWN_SCANNERS) {
    for (const dir of dirs) {
      if (exts.some((ext) => existsSync(join(dir, `${scanner}${ext}`)))) {
        found.add(scanner);
        break;
      }
    }
  }
  return [...found];
}

/** Inspect workspace files, git branch, ecosystems, and installed security/GitOps scanners. */
export function detectWorkspaceContext(
  cwd: string,
  pathEnv: string = process.env.PATH ?? "",
): WorkspaceSecurityContext {
  const exists = Boolean(cwd) && existsSync(cwd);
  if (!exists) {
    return {
      isGitRepo: false,
      isProtectedBranch: false,
      isGitOpsRepo: false,
      ecosystems: [],
      availableScanners: findInstalledScanners(pathEnv),
    };
  }

  const gitInfo = readGitBranch(cwd);
  const branch = gitInfo.branch;
  const isProtectedBranch = Boolean(branch && PROTECTED_BRANCHES.has(branch));

  let rootEntries: string[] = [];
  try {
    rootEntries = readdirSync(cwd);
  } catch {
    rootEntries = [];
  }
  const entrySet = new Set(rootEntries);

  const ecosystems: string[] = [];
  let isGitOpsRepo = false;

  if (entrySet.has("package.json")) ecosystems.push("node");
  if (entrySet.has("pyproject.toml") || entrySet.has("requirements.txt") || entrySet.has("setup.py")) {
    ecosystems.push("python");
  }
  if (entrySet.has("go.mod")) ecosystems.push("go");
  if (entrySet.has("Cargo.toml")) ecosystems.push("rust");

  if (entrySet.has("Chart.yaml") || entrySet.has("charts")) {
    ecosystems.push("helm");
    isGitOpsRepo = true;
  }
  if (
    entrySet.has("kustomization.yaml") ||
    entrySet.has("kustomization.yml") ||
    entrySet.has("k8s") ||
    entrySet.has("manifests") ||
    entrySet.has("argocd") ||
    entrySet.has("flux")
  ) {
    ecosystems.push("kubernetes");
    isGitOpsRepo = true;
  }
  if (rootEntries.some((f) => f.endsWith(".tf"))) {
    ecosystems.push("terraform");
    isGitOpsRepo = true;
  }
  if (entrySet.has("Pulumi.yaml") || entrySet.has("Pulumi.yml")) {
    ecosystems.push("pulumi");
    isGitOpsRepo = true;
  }
  if (entrySet.has("ansible.cfg") || entrySet.has("playbook.yml")) {
    ecosystems.push("ansible");
    isGitOpsRepo = true;
  }
  if (existsSync(join(cwd, ".github", "workflows"))) {
    ecosystems.push("github-actions");
    isGitOpsRepo = true;
  }
  if (
    entrySet.has("Dockerfile") ||
    entrySet.has("docker-compose.yml") ||
    entrySet.has("docker-compose.yaml") ||
    entrySet.has("compose.yaml") ||
    entrySet.has("compose.yml")
  ) {
    ecosystems.push("docker");
    isGitOpsRepo = true;
  }

  return {
    isGitRepo: gitInfo.isGitRepo,
    branch,
    isProtectedBranch,
    isGitOpsRepo,
    ecosystems,
    availableScanners: findInstalledScanners(pathEnv),
  };
}

function normalizeRelativePath(rawPath: string, cwd: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  const resolved = resolve(cwd, trimmed);
  const rel = relative(cwd, resolved).replace(/\\/g, "/");
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return trimmed.replace(/\\/g, "/");
  }
  return rel;
}

/** Check whether a file path points to a sensitive secret, key, or credential artifact. */
export function isSensitiveFilePath(rawPath: string, cwd: string): boolean {
  const normalized = normalizeRelativePath(rawPath, cwd);
  if (!normalized) return false;

  const base = basename(normalized);
  const lowerBase = base.toLowerCase();
  if (SAFE_ENV_TEMPLATE_NAMES.has(lowerBase)) {
    return false;
  }

  if (/^\.env(\.|$)/i.test(base)) return true;
  if (/\.(pem|key|p12|pfx|jks|tfstate|tfstate\.backup)$/i.test(base)) return true;
  if (SENSITIVE_EXACT_NAMES.has(lowerBase)) return true;
  if (normalized === ".git/config" || normalized.startsWith(".git/hooks/")) return true;

  return false;
}

function detectHardcodedSecret(text: string): string | undefined {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.regex.test(text)) {
      return pattern.label;
    }
  }
  return undefined;
}

function extractWrittenText(toolName: string, input: Record<string, unknown>): string {
  if (toolName === "write") {
    return typeof input.content === "string" ? input.content : "";
  }
  const chunks: string[] = [];
  if (typeof input.newText === "string") chunks.push(input.newText);
  if (Array.isArray(input.edits)) {
    for (const item of input.edits) {
      if (typeof item === "object" && item !== null && typeof (item as { newText?: unknown }).newText === "string") {
        chunks.push((item as { newText: string }).newText);
      }
    }
  }
  return chunks.join("\n");
}

function splitCommandSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i] ?? "";
    const next = command[i + 1] ?? "";

    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        current += ch + next;
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i++;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "\n") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i] ?? "";
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        current += segment[++i] ?? "";
        continue;
      }
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }

    current += ch;
  }

  if (current) tokens.push(current);
  return tokens;
}

function stripEnvAssignments(tokens: string[]): string[] {
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i] ?? "";
    if (tok === "sudo" || tok === "env") {
      i++;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      i++;
      continue;
    }
    break;
  }
  return tokens.slice(i);
}

const KUBECTL_VALUE_FLAGS = new Set([
  "-n",
  "--namespace",
  "--context",
  "--cluster",
  "--user",
  "--kubeconfig",
  "-s",
  "--server",
  "--token",
  "--as",
  "--as-group",
]);

const HELM_VALUE_FLAGS = new Set([
  "-n",
  "--namespace",
  "--kube-context",
  "--kubeconfig",
  "--registry-config",
  "--repository-config",
]);

const TERRAFORM_VALUE_FLAGS = new Set(["-chdir"]);

function findSubcommand(args: string[], valueFlags: ReadonlySet<string>): string | undefined {
  let idx = 0;
  while (idx < args.length) {
    const arg = args[idx] ?? "";
    if (valueFlags.has(arg)) {
      idx += 2;
      continue;
    }
    if (arg.startsWith("-")) {
      idx++;
      continue;
    }
    return arg;
  }
  return undefined;
}

function evaluateGitCommand(args: string[], context?: WorkspaceSecurityContext): SecurityPolicyDecision {
  let idx = 0;
  while (idx < args.length) {
    const arg = args[idx] ?? "";
    if (GIT_GLOBAL_VALUE_FLAGS.has(arg)) {
      idx += 2;
      continue;
    }
    if (arg.startsWith("-")) {
      idx++;
      continue;
    }
    break;
  }

  const subcommand = args[idx];
  if (subcommand !== "push") {
    return { allowed: true };
  }

  const pushArgs = args.slice(idx + 1);
  const positionals: string[] = [];

  for (const arg of pushArgs) {
    if (arg === "--force" || arg === "--force-with-lease" || arg === "--force-if-includes") {
      return {
        allowed: false,
        reason: `GitOps guardrail: "${arg}" in "git push" is blocked to protect shared git history.`,
      };
    }
    if (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("f")) {
      return {
        allowed: false,
        reason: `GitOps guardrail: force flag "${arg}" in "git push" is blocked to protect shared git history.`,
      };
    }
    if (!arg.startsWith("-")) {
      positionals.push(arg);
    }
  }

  for (const pos of positionals) {
    const targetRef = pos.includes(":") ? (pos.split(":").pop() ?? "") : pos;
    const cleanRef = targetRef.replace(/^refs\/heads\//, "");
    if (PROTECTED_BRANCHES.has(cleanRef)) {
      return {
        allowed: false,
        reason: `GitOps guardrail: direct push to protected branch "${cleanRef}" is blocked. Push a feature branch and open a PR.`,
      };
    }
  }

  // Bare `git push` or `git push origin` while checked out on a protected branch
  if (positionals.length <= 1 && context?.isProtectedBranch) {
    return {
      allowed: false,
      reason: `GitOps guardrail: direct "git push" while on protected branch "${context.branch}" is blocked. Create a feature branch and open a PR.`,
    };
  }

  return { allowed: true };
}

function evaluateBashSegment(
  segment: string,
  cwd: string,
  context?: WorkspaceSecurityContext,
): SecurityPolicyDecision {
  const rawTokens = tokenizeSegment(segment);
  const tokens = stripEnvAssignments(rawTokens);
  if (tokens.length === 0) return { allowed: true };

  const cmd = basename(tokens[0] ?? "");
  const args = tokens.slice(1);
  const hasDryRun = args.some((a) => a === "--dry-run" || a.startsWith("--dry-run="));

  if (cmd === "git") {
    return evaluateGitCommand(args, context);
  }

  if (cmd === "kubectl") {
    const sub = findSubcommand(args, KUBECTL_VALUE_FLAGS);
    if (sub && KUBECTL_MUTATING_SUBCOMMANDS.has(sub) && !hasDryRun) {
      return {
        allowed: false,
        reason: `GitOps guardrail: imperative "kubectl ${sub}" is blocked. Update declarative manifests/PR or use "--dry-run=client".`,
      };
    }
  }

  if (cmd === "helm") {
    const sub = findSubcommand(args, HELM_VALUE_FLAGS);
    if (sub && HELM_MUTATING_SUBCOMMANDS.has(sub) && !hasDryRun) {
      return {
        allowed: false,
        reason: `GitOps guardrail: imperative "helm ${sub}" is blocked. Use "helm lint"/"helm template" or "--dry-run" and deploy via PR.`,
      };
    }
  }

  if (cmd === "terraform" || cmd === "tofu") {
    const sub = findSubcommand(args, TERRAFORM_VALUE_FLAGS);
    if (sub && TERRAFORM_MUTATING_SUBCOMMANDS.has(sub)) {
      return {
        allowed: false,
        reason: `GitOps guardrail: imperative "${cmd} ${sub}" is blocked. Use "${cmd} validate"/"${cmd} plan" and apply through reviewed CI/CD.`,
      };
    }
  }

  if (cmd === "argocd") {
    const nonFlags = args.filter((a) => !a.startsWith("-"));
    if (nonFlags[0] === "app" && (nonFlags[1] === "sync" || nonFlags[1] === "delete" || nonFlags[1] === "terminate-op")) {
      return {
        allowed: false,
        reason: `GitOps guardrail: imperative "argocd app ${nonFlags[1]}" is blocked. Reconcile via declarative Git changes.`,
      };
    }
  }

  if (FILE_READ_COMMANDS.has(cmd)) {
    for (const arg of args) {
      if (arg.startsWith("-")) continue;
      if (isSensitiveFilePath(arg, cwd)) {
        return {
          allowed: false,
          reason: `DevSecOps guardrail: reading sensitive file "${arg}" via "${cmd}" is blocked to prevent secret exposure.`,
        };
      }
    }
  }

  return { allowed: true };
}

/**
 * Evaluate always-on GitOps and DevSecOps guardrails for tool calls.
 */
export function evaluateGitOpsDevSecOpsPolicy(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
  context?: WorkspaceSecurityContext,
): SecurityPolicyDecision {
  if (toolName === "bash") {
    const command = typeof input.command === "string" ? input.command : "";
    if (!command.trim()) return { allowed: true };

    if (/\b(curl|wget)\b[^\n|]*\|\s*(env\s+)?(sh|bash|zsh|dash|pwsh|powershell)\b/i.test(command)) {
      return {
        allowed: false,
        reason: "DevSecOps guardrail: piping remote scripts directly to a shell interpreter is blocked.",
      };
    }

    for (const segment of splitCommandSegments(command)) {
      const res = evaluateBashSegment(segment, cwd, context);
      if (!res.allowed) return res;
    }

    return { allowed: true };
  }

  if (toolName === "read" || toolName === "write" || toolName === "edit") {
    const rawPath = typeof input.path === "string" ? input.path : "";
    if (rawPath && isSensitiveFilePath(rawPath, cwd)) {
      return {
        allowed: false,
        reason: `DevSecOps guardrail: "${toolName}" on sensitive credential/secret path "${rawPath}" is blocked. Use a template file like .env.example instead.`,
      };
    }

    if (toolName === "write" || toolName === "edit") {
      const writtenText = extractWrittenText(toolName, input);
      const secretMatch = writtenText ? detectHardcodedSecret(writtenText) : undefined;
      if (secretMatch) {
        return {
          allowed: false,
          reason: `DevSecOps guardrail: blocked "${toolName}" on "${rawPath}" because it appears to contain a hardcoded ${secretMatch}.`,
        };
      }

      if (context?.isProtectedBranch) {
        return {
          allowed: true,
          warning: `GitOps warning: modifying "${rawPath}" while on protected branch "${context.branch}". Prefer creating a feature branch for PR review.`,
        };
      }
    }
  }

  return { allowed: true };
}

/** Format detected GitOps/DevSecOps context for prompts and `/gitops` command output. */
export function formatWorkspaceSecuritySummary(context: WorkspaceSecurityContext): string {
  const branchText = context.isGitRepo
    ? `${context.branch ?? "detached"}${context.isProtectedBranch ? " (protected)" : ""}`
    : "not a git repo";
  const ecosystemsText = context.ecosystems.length > 0 ? context.ecosystems.join(", ") : "general";
  const scannersText = context.availableScanners.length > 0 ? context.availableScanners.join(", ") : "built-in git/diff checks";
  return [
    `GitOps mode: ${context.isGitOpsRepo ? "declarative IaC/CI detected" : "standard git workflow"}`,
    `Branch: ${branchText}`,
    `Ecosystems: ${ecosystemsText}`,
    `Available scanners: ${scannersText}`,
  ].join(" | ");
}
