import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { main, VERSION } from "@earendil-works/pi-coding-agent";
import {
  extractAgentDirFlag,
  readJsonObjectSafe,
  resolveFaAgentDir,
  seedFallbackFromPi,
  shouldAutoSelectFpt,
} from "./config/agent-dir.js";
import { createFaExtension } from "./extension/index.js";
import { fetchFptModels, FPT_PROVIDER_ID, resolveFptBaseUrl } from "./providers/fpt.js";

const PI_SUBCOMMANDS = new Set(["auth", "install", "remove", "update", "list", "config", "mcp"]);
const DEFAULT_INSTALL_SH_URL = "https://raw.githubusercontent.com/uranium89/fa/main/install.sh";
const DEFAULT_INSTALL_PS1_URL = "https://raw.githubusercontent.com/uranium89/fa/main/install.ps1";
const __appDir = dirname(fileURLToPath(import.meta.url));

function readFaVersion(): string {
  try {
    const pkgPath = resolve(__appDir, "..", "package.json");
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback to Pi version if package.json cannot be read
  }
  return VERSION;
}

export function isSelfUpdateCommand(args: readonly string[]): boolean {
  if (args[0] !== "update") return false;
  for (let i = 1; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--version") {
      i++;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return false;
  }
  return true;
}

export interface UpdateCommandSpec {
  command: string;
  args: string[];
}

function parseSafeUpdateFlags(args: readonly string[]): { fromSource: boolean; version?: string } {
  let fromSource = false;
  let version: string | undefined;
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--from-source") {
      fromSource = true;
    } else if (arg === "--version") {
      const next = args[++i];
      if (next && /^[a-zA-Z0-9._-]+$/.test(next)) {
        version = next;
      }
    }
  }
  return { fromSource, version };
}

export function buildUpdateCommand(
  platform: NodeJS.Platform,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): UpdateCommandSpec {
  const { fromSource, version } = parseSafeUpdateFlags(args);

  if (platform === "win32") {
    const url = env.FA_INSTALL_PS1_URL?.trim() || DEFAULT_INSTALL_PS1_URL;
    const escapedUrl = url.replace(/'/g, "''");
    const flags: string[] = [];
    if (fromSource) flags.push("-FromSource");
    if (version) flags.push(`-Version '${version}'`);
    const scriptArgs = flags.length > 0 ? ` ${flags.join(" ")}` : "";
    return {
      command: "powershell",
      args: [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `& ([scriptblock]::Create((Invoke-RestMethod '${escapedUrl}')))${scriptArgs}`,
      ],
    };
  }

  const url = env.FA_INSTALL_SH_URL?.trim() || DEFAULT_INSTALL_SH_URL;
  const escapedUrl = url.replace(/'/g, "'\\''");
  const shFlags: string[] = [];
  if (fromSource) shFlags.push("--from-source");
  if (version) shFlags.push("--version", version);
  const flagTail = shFlags.length > 0 ? ` -s -- ${shFlags.join(" ")}` : "";
  return {
    command: "sh",
    args: ["-c", `curl -fsSL '${escapedUrl}' | sh${flagTail}`],
  };
}

function executeUpdateCommand(spec: UpdateCommandSpec): number {
  const result = spawnSync(spec.command, spec.args, { stdio: "inherit" });
  return result.status ?? 1;
}

interface ModelsStoreData {
  [providerId: string]: {
    models: Array<{ id: string; baseUrl?: string; [key: string]: unknown }>;
    checkedAt?: number;
  };
}

function isOffline(args: readonly string[], env: NodeJS.ProcessEnv): boolean {
  const flag = env.PI_OFFLINE?.toLowerCase();
  return args.includes("--offline") || flag === "1" || flag === "true" || flag === "yes";
}

function hasExplicitModelOrSessionFlag(args: readonly string[]): boolean {
  for (const arg of args) {
    if (arg === "--") break;
    if (
      arg === "--provider" ||
      arg === "--model" ||
      arg === "--models" ||
      arg === "--continue" ||
      arg === "-c" ||
      arg === "--resume" ||
      arg === "-r" ||
      arg === "--session" ||
      arg === "--fork" ||
      arg === "--help" ||
      arg === "-h" ||
      arg === "--version" ||
      arg === "-v" ||
      arg === "--list-models"
    ) {
      return true;
    }
  }
  return false;
}

function readFptApiKey(env: NodeJS.ProcessEnv, authData: Record<string, unknown>): string | undefined {
  const fromEnv = env.FPT_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const entry = authData[FPT_PROVIDER_ID];
  if (typeof entry === "object" && entry !== null) {
    const key = (entry as { key?: unknown }).key;
    if (typeof key === "string" && key.trim().length > 0) return key.trim();
  }
  return undefined;
}

function readModelsStore(storePath: string): ModelsStoreData {
  if (!existsSync(storePath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(storePath, "utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as ModelsStoreData;
    }
  } catch {
    // Ignore malformed store; refresh will overwrite
  }
  return {};
}

async function ensureFptModelsPrewarmed(
  agentDir: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  fetchFn?: typeof fetch,
): Promise<Array<{ id: string }>> {
  const storePath = join(agentDir, "models-store.json");
  const store = readModelsStore(storePath);
  const baseUrl = resolveFptBaseUrl(env);
  const cached = store[FPT_PROVIDER_ID];
  const cachedModels = cached?.models ?? [];
  const baseUrlMatches = cachedModels.length > 0 && cachedModels[0]?.baseUrl === baseUrl;
  const isFresh = typeof cached?.checkedAt === "number" && Date.now() - cached.checkedAt < 5 * 60_000;
  const forceRefresh = args.includes("--list-models");

  if (isOffline(args, env)) {
    return cachedModels;
  }

  const authData = readJsonObjectSafe(join(agentDir, "auth.json"));
  const apiKey = readFptApiKey(env, authData);
  if (!apiKey) {
    return cachedModels;
  }

  if (baseUrlMatches && isFresh && !forceRefresh) {
    return cachedModels;
  }

  try {
    const models = await fetchFptModels({
      baseUrl,
      apiKey,
      signal: AbortSignal.timeout(10_000),
      fetchFn,
    });
    if (models.length > 0) {
      mkdirSync(agentDir, { recursive: true });
      store[FPT_PROVIDER_ID] = {
        models: models as unknown as ModelsStoreData[string]["models"],
        checkedAt: Date.now(),
      };
      writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
      return models;
    }
  } catch {
    // Keep cached models when offline or endpoint unreachable
  }

  return cachedModels;
}

async function promptSecret(message: string): Promise<string> {
  return new Promise((resolvePromise) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${message}: `, (answer) => {
      rl.close();
      resolvePromise(answer.trim());
    });
  });
}

async function handleFptAuthCommand(args: readonly string[], agentDir: string): Promise<boolean> {
  if (args[0] !== "auth") return false;
  const action = args[1];
  const target = args[2];
  if (target !== FPT_PROVIDER_ID && !args.includes("--provider=fpt")) {
    const idx = args.indexOf("--provider");
    if (idx === -1 || args[idx + 1] !== FPT_PROVIDER_ID) {
      return false;
    }
  }

  const authPath = join(agentDir, "auth.json");
  const authData = readJsonObjectSafe(authPath);

  if (action === "login") {
    if (!process.stdin.isTTY) {
      console.error("fa auth login fpt requires an interactive terminal (or set FPT_API_KEY).");
      process.exitCode = 1;
      return true;
    }
    const key = await promptSecret("Enter FPT AI Factory API key");
    if (!key) {
      console.error("Login cancelled: empty API key.");
      process.exitCode = 1;
      return true;
    }
    mkdirSync(agentDir, { recursive: true });
    authData[FPT_PROVIDER_ID] = { type: "api_key", key };
    writeFileSync(authPath, JSON.stringify(authData, null, 2), "utf8");
    const settingsPath = join(agentDir, "settings.json");
    const settingsData = readJsonObjectSafe(settingsPath);
    settingsData.defaultProvider = FPT_PROVIDER_ID;
    delete settingsData.defaultModel;
    writeFileSync(settingsPath, JSON.stringify(settingsData, null, 2), "utf8");
    console.log(`Saved API key for FPT AI Factory. Credentials saved to ${authPath}`);
    return true;
  }

  if (action === "logout") {
    delete authData[FPT_PROVIDER_ID];
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(authPath, JSON.stringify(authData, null, 2), "utf8");
    console.log("Removed stored credentials for fpt.");
    return true;
  }

  if (action === "check") {
    const apiKey = readFptApiKey(process.env, authData);
    const ready = Boolean(apiKey);
    if (args.includes("--json")) {
      console.log(JSON.stringify({ status: ready ? "ready" : "not_ready", provider: FPT_PROVIDER_ID }));
    } else {
      console.log(ready ? "ready" : "not_ready");
    }
    process.exitCode = ready ? 0 : 1;
    return true;
  }

  return false;
}

export interface RunCliOptions {
  fetchFn?: typeof fetch;
  mainFn?: typeof main;
  runUpdateFn?: (spec: UpdateCommandSpec) => Promise<number> | number;
}

export async function runCli(cliArgs: string[], options: RunCliOptions = {}): Promise<void> {
  if (cliArgs.includes("--version") || cliArgs.includes("-v")) {
    console.log(readFaVersion());
    return;
  }

  if (isSelfUpdateCommand(cliArgs)) {
    const spec = buildUpdateCommand(process.platform, cliArgs, process.env);
    const code = await (options.runUpdateFn ? options.runUpdateFn(spec) : executeUpdateCommand(spec));
    if (code !== 0) {
      process.exitCode = code;
    }
    return;
  }

  const agentDir = resolveFaAgentDir(cliArgs, process.env);
  process.env.PI_CODING_AGENT_DIR = agentDir;

  const isDefaultFaDir =
    !extractAgentDirFlag(cliArgs) &&
    !process.env.FA_CODING_AGENT_DIR?.trim() &&
    !process.env.PI_CODING_AGENT_DIR_EXPLICIT &&
    agentDir === join(homedir(), ".fa", "agent");

  if (isDefaultFaDir) {
    try {
      seedFallbackFromPi(agentDir);
    } catch {
      // Non-fatal if home/fallback directory is unreadable or read-only
    }
  }

  if (await handleFptAuthCommand(cliArgs, agentDir)) {
    return;
  }

  const subcommand = cliArgs[0];
  let effectiveArgs = [...cliArgs];

  if (!subcommand || !PI_SUBCOMMANDS.has(subcommand)) {
    const fptModels = await ensureFptModelsPrewarmed(agentDir, effectiveArgs, process.env, options.fetchFn);
    if (!hasExplicitModelOrSessionFlag(effectiveArgs) && fptModels.length > 0) {
      const settings = readJsonObjectSafe(join(agentDir, "settings.json"));
      const authData = readJsonObjectSafe(join(agentDir, "auth.json"));
      if (shouldAutoSelectFpt(process.env, settings, authData)) {
        const firstModel = fptModels[0];
        if (firstModel) {
          effectiveArgs = ["--provider", FPT_PROVIDER_ID, "--model", firstModel.id, ...effectiveArgs];
        }
      }
    }
  }

  const invokeMain = options.mainFn ?? main;
  await invokeMain(effectiveArgs, {
    extensionFactories: [
      {
        name: "fa-astack",
        factory: createFaExtension({ fptFetchFn: options.fetchFn }),
      },
    ],
  });
}
