import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

function expandHome(rawPath: string, homeDir: string): string {
  if (rawPath === "~") return homeDir;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return join(homeDir, rawPath.slice(2));
  }
  return rawPath;
}

export function extractAgentDirFlag(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") break;
    if (arg === "--agent-dir") {
      const next = args[i + 1];
      if (next && !next.startsWith("-")) {
        return next;
      }
    }
  }
  return undefined;
}

export function resolveFaAgentDir(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
): string {
  const fromFlag = extractAgentDirFlag(args);
  if (fromFlag) {
    return resolve(expandHome(fromFlag, homeDir));
  }

  const fromFaEnv = env.FA_CODING_AGENT_DIR?.trim();
  if (fromFaEnv) {
    return resolve(expandHome(fromFaEnv, homeDir));
  }

  const fromPiEnv = env.PI_CODING_AGENT_DIR?.trim();
  if (fromPiEnv) {
    return resolve(expandHome(fromPiEnv, homeDir));
  }

  return join(homeDir, ".fa", "agent");
}

export interface SeedFallbackResult {
  copied: string[];
}

export function seedFallbackFromPi(
  faAgentDir: string,
  piAgentDir: string = join(homedir(), ".pi", "agent"),
): SeedFallbackResult {
  const copied: string[] = [];

  if (!existsSync(piAgentDir)) {
    return { copied };
  }

  for (const filename of ["auth.json", "settings.json"] as const) {
    const target = join(faAgentDir, filename);
    const source = join(piAgentDir, filename);
    if (!existsSync(target) && existsSync(source)) {
      mkdirSync(faAgentDir, { recursive: true });
      copyFileSync(source, target);
      copied.push(filename);
    }
  }

  return { copied };
}

export function readJsonObjectSafe(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function hasStoredFptCredential(authData: Record<string, unknown>): boolean {
  const entry = authData.fpt;
  if (typeof entry !== "object" || entry === null) return false;
  const candidate = entry as { type?: unknown; key?: unknown; access?: unknown };
  if (candidate.type === "api_key" && typeof candidate.key === "string" && candidate.key.trim().length > 0) {
    return true;
  }
  if (candidate.type === "oauth" && typeof candidate.access === "string" && candidate.access.trim().length > 0) {
    return true;
  }
  return false;
}

export function shouldAutoSelectFpt(
  env: NodeJS.ProcessEnv,
  settings: Record<string, unknown>,
  authData: Record<string, unknown>,
): boolean {
  const hasEnvKey = typeof env.FPT_API_KEY === "string" && env.FPT_API_KEY.trim().length > 0;
  if (hasEnvKey) {
    return true;
  }
  const hasStored = hasStoredFptCredential(authData);
  if (settings.defaultProvider === "fpt") {
    const hasDefaultModel = typeof settings.defaultModel === "string" && settings.defaultModel.trim().length > 0;
    return !hasDefaultModel && hasStored;
  }
  if (typeof settings.defaultProvider === "string" && settings.defaultProvider.trim().length > 0) {
    return false;
  }
  return hasStored;
}
