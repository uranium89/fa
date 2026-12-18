import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  Api,
  ApiKeyAuth,
  ApiKeyCredential,
  AuthResult,
  Credential,
  Model,
  ModelAuth,
  OAuthAuth,
  OAuthCredential,
  Provider,
} from "@earendil-works/pi-ai";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { opencodeProvider } from "@earendil-works/pi-ai/providers/opencode";

export const OPENCODE_PROVIDER_ID = "opencode";
export const OPENCODE_GO_PROVIDER_ID = "opencode-go";
export const OPENCODE_PROVIDER_IDS = [OPENCODE_PROVIDER_ID, OPENCODE_GO_PROVIDER_ID] as const;
export const DEFAULT_OPENCODE_CONSOLE_URL = "https://opencode.ai/console";
export const OPENCODE_DEVICE_CLIENT_ID = "opencode-cli";
export const OPENCODE_ACCOUNT_AUTH_NAME = "OpenCode account";

const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
const REFRESH_SKEW_MS = 5 * 60_000;
const MODELS_STORE_FILE = "models-store.json";

export type OpenCodeProviderId = (typeof OPENCODE_PROVIDER_IDS)[number];

export interface OpenCodeAccountMetadata {
  server: string;
  accountID?: string;
  email?: string;
  orgID?: string;
  orgName?: string;
}

export interface OpenCodeAccountCredential extends OAuthCredential {
  metadata?: OpenCodeAccountMetadata;
}

export interface OpenCodeDeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUriComplete: string;
  expiresIn: number;
  intervalSeconds: number;
}

export interface OpenCodeDeviceCodeNotification {
  userCode: string;
  verificationUri: string;
  intervalSeconds: number;
  expiresInSeconds: number;
}

interface OpenCodeTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  orgId?: string | null;
}

export interface OpenCodeHttpOptions {
  server?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

export class OpenCodeSignedOutError extends Error {
  constructor() {
    super("OpenCode account session expired or revoked; sign in again with `fa auth login opencode`.");
    this.name = "OpenCodeSignedOutError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeOpenCodeConsoleUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Invalid OpenCode Console URL: ${input}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`Invalid OpenCode Console URL protocol: ${url.protocol}`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function resolveOpenCodeConsoleUrl(server?: string): string {
  return normalizeOpenCodeConsoleUrl(server ?? DEFAULT_OPENCODE_CONSOLE_URL);
}

function requiredString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`OpenCode response missing field: ${field}`);
  }
  return value;
}

function validateVerificationUri(raw: unknown, server: string): string {
  if (typeof raw !== "string" || raw.length === 0) {
    throw new Error("OpenCode device authorization response is missing verification_uri_complete");
  }
  let url: URL;
  try {
    // OpenCode returns a root-relative path such as /console/device?user_code=...; resolve it
    // against the configured console origin. Reject protocol-relative URLs ("//host").
    url = raw.startsWith("/") && !raw.startsWith("//") ? new URL(raw, server) : new URL(raw);
  } catch {
    throw new Error("Invalid OpenCode device verification URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Untrusted OpenCode device verification URL protocol");
  }
  return url.href;
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function parseDeviceCodePayload(payload: unknown, server: string): OpenCodeDeviceCode {
  if (!isRecord(payload)) throw new Error("Invalid OpenCode device authorization response");
  const deviceCode = requiredString(payload, "device_code");
  const userCode = requiredString(payload, "user_code");
  const verificationUriComplete = validateVerificationUri(payload.verification_uri_complete, server);
  const expiresInRaw = payload.expires_in;
  const expiresIn = typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw) && expiresInRaw > 0 ? expiresInRaw : 0;
  if (expiresIn <= 0) throw new Error("Invalid OpenCode device authorization expires_in");
  const intervalRaw = payload.interval;
  const intervalSeconds =
    typeof intervalRaw === "number" && Number.isFinite(intervalRaw) && intervalRaw >= 0 ? intervalRaw : 5;
  return { deviceCode, userCode, verificationUriComplete, expiresIn, intervalSeconds };
}

function parseTokenPayload(payload: unknown): OpenCodeTokenResponse {
  if (!isRecord(payload)) throw new Error("Invalid OpenCode token response");
  const accessToken = requiredString(payload, "access_token");
  const refreshToken = requiredString(payload, "refresh_token");
  const expiresInRaw = payload.expires_in;
  const expiresIn = typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw) && expiresInRaw > 0 ? expiresInRaw : 0;
  if (expiresIn <= 0) throw new Error("Invalid OpenCode token expires_in");
  const orgId = typeof payload.org_id === "string" && payload.org_id.length > 0 ? payload.org_id : null;
  return { accessToken, refreshToken, expiresIn, orgId };
}

export async function requestOpenCodeDeviceCode(options: OpenCodeHttpOptions = {}): Promise<OpenCodeDeviceCode> {
  const server = resolveOpenCodeConsoleUrl(options.server);
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const response = await fetchImpl(`${server}/auth/device/code`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: OPENCODE_DEVICE_CLIENT_ID, supports_org_scope: true }),
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(`OpenCode device authorization failed with HTTP ${response.status}`);
  }
  return parseDeviceCodePayload(await readJsonBody(response), server);
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Login cancelled"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Login cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function exchangeDeviceToken(
  server: string,
  deviceCode: string,
  options: OpenCodeHttpOptions,
): Promise<{ ok: true; token: OpenCodeTokenResponse } | { ok: false; error?: string; status: number }> {
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const response = await fetchImpl(`${server}/auth/device/token`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: DEVICE_GRANT_TYPE,
      device_code: deviceCode,
      client_id: OPENCODE_DEVICE_CLIENT_ID,
    }),
    signal: options.signal,
  });
  const payload = await readJsonBody(response);
  if (response.ok) {
    return { ok: true, token: parseTokenPayload(payload) };
  }
  const error = isRecord(payload) && typeof payload.error === "string" ? payload.error : undefined;
  return { ok: false, error, status: response.status };
}

interface OpenCodeIdentity {
  user: { id: string; email: string };
  orgs: Array<{ id: string; name: string }>;
}

async function fetchOpenCodeIdentity(
  server: string,
  accessToken: string,
  options: OpenCodeHttpOptions,
): Promise<OpenCodeIdentity> {
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const headers = { accept: "application/json", authorization: `Bearer ${accessToken}` };
  const [userResponse, orgsResponse] = await Promise.all([
    fetchImpl(`${server}/api/user`, { method: "GET", headers, signal: options.signal }),
    fetchImpl(`${server}/api/orgs`, { method: "GET", headers, signal: options.signal }),
  ]);
  if (!userResponse.ok) throw new Error(`OpenCode user request failed with HTTP ${userResponse.status}`);
  if (!orgsResponse.ok) throw new Error(`OpenCode organizations request failed with HTTP ${orgsResponse.status}`);
  const userPayload = await readJsonBody(userResponse);
  const orgsPayload = await readJsonBody(orgsResponse);
  if (!isRecord(userPayload)) throw new Error("Invalid OpenCode user response");
  const user = {
    id: requiredString(userPayload, "id"),
    email: requiredString(userPayload, "email"),
  };
  if (!Array.isArray(orgsPayload)) throw new Error("Invalid OpenCode organizations response");
  const orgs: Array<{ id: string; name: string }> = [];
  for (const item of orgsPayload) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== "string" || item.id.length === 0) continue;
    if (typeof item.name !== "string" || item.name.length === 0) continue;
    orgs.push({ id: item.id, name: item.name });
  }
  return { user, orgs };
}

async function credentialFromToken(
  server: string,
  token: OpenCodeTokenResponse,
  options: OpenCodeHttpOptions & { nowFn?: () => number },
): Promise<OpenCodeAccountCredential> {
  const identity = await fetchOpenCodeIdentity(server, token.accessToken, options);
  let org: { id: string; name: string } | undefined;
  if (token.orgId) {
    org = identity.orgs.find((item) => item.id === token.orgId);
    if (!org) throw new Error(`OpenCode organization not found: ${token.orgId}`);
  } else {
    org = [...identity.orgs].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0];
  }
  const now = (options.nowFn ?? Date.now)();
  const metadata: OpenCodeAccountMetadata = { server, accountID: identity.user.id, email: identity.user.email };
  if (org) {
    metadata.orgID = org.id;
    metadata.orgName = org.name;
  }
  return {
    type: "oauth",
    access: token.accessToken,
    refresh: token.refreshToken,
    expires: now + token.expiresIn * 1000,
    metadata,
  };
}

export interface RunOpenCodeDeviceLoginOptions extends OpenCodeHttpOptions {
  onDeviceCode?: (info: OpenCodeDeviceCodeNotification) => void;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  nowFn?: () => number;
}

export async function runOpenCodeDeviceLogin(
  options: RunOpenCodeDeviceLoginOptions = {},
): Promise<OpenCodeAccountCredential> {
  const server = resolveOpenCodeConsoleUrl(options.server);
  const device = await requestOpenCodeDeviceCode({ ...options, server });
  options.onDeviceCode?.({
    userCode: device.userCode,
    verificationUri: device.verificationUriComplete,
    intervalSeconds: device.intervalSeconds,
    expiresInSeconds: device.expiresIn,
  });

  const now = options.nowFn ?? Date.now;
  const sleep = options.sleepFn ?? abortableSleep;
  const deadline = now() + device.expiresIn * 1000;
  let intervalMs = Math.max(0, Math.floor(device.intervalSeconds * 1000));
  while (now() < deadline) {
    await sleep(intervalMs, options.signal);
    options.signal?.throwIfAborted();
    const result = await exchangeDeviceToken(server, device.deviceCode, { ...options, server });
    if (result.ok) {
      return credentialFromToken(server, result.token, { ...options, server });
    }
    if (result.error === "authorization_pending") continue;
    if (result.error === "slow_down") {
      intervalMs += 5_000;
      continue;
    }
    if (result.error === "expired_token") throw new Error("OpenCode device code expired. Run `fa auth login opencode` again.");
    if (result.error === "access_denied") throw new Error("OpenCode device authorization was denied.");
    throw new Error(
      `OpenCode device token request failed with HTTP ${result.status}${result.error ? `: ${result.error}` : ""}`,
    );
  }
  throw new Error("OpenCode device flow timed out");
}

export interface RefreshOpenCodeCredentialOptions extends OpenCodeHttpOptions {
  nowFn?: () => number;
}

function credentialServer(credential: OpenCodeAccountCredential, server?: string): string {
  return resolveOpenCodeConsoleUrl(server ?? credential.metadata?.server);
}

export async function refreshOpenCodeCredential(
  credential: OpenCodeAccountCredential,
  options: RefreshOpenCodeCredentialOptions = {},
): Promise<OpenCodeAccountCredential> {
  const server = credentialServer(credential, options.server);
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const response = await fetchImpl(`${server}/auth/device/token`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: credential.refresh,
      client_id: OPENCODE_DEVICE_CLIENT_ID,
    }),
    signal: options.signal,
  });
  const payload = await readJsonBody(response);
  if (response.status === 400) {
    if (isRecord(payload) && payload.error === "invalid_grant") {
      throw new OpenCodeSignedOutError();
    }
    throw new Error("OpenCode token refresh failed with HTTP 400");
  }
  if (!response.ok) {
    throw new Error(`OpenCode token refresh failed with HTTP ${response.status}`);
  }
  const token = parseTokenPayload(payload);
  const now = (options.nowFn ?? Date.now)();
  const metadata: OpenCodeAccountMetadata = { ...credential.metadata, server };
  if (token.orgId) {
    metadata.orgID = token.orgId;
    metadata.orgName =
      credential.metadata?.orgID === token.orgId && typeof credential.metadata?.orgName === "string"
        ? credential.metadata.orgName
        : token.orgId;
  }
  return {
    type: "oauth",
    access: token.accessToken,
    refresh: token.refreshToken,
    expires: now + token.expiresIn * 1000,
    metadata,
  };
}

export async function revokeOpenCodeCredential(
  credential: OpenCodeAccountCredential,
  options: OpenCodeHttpOptions = {},
): Promise<void> {
  const server = credentialServer(credential, options.server);
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const body = new URLSearchParams({
    token: credential.refresh,
    token_type_hint: "refresh_token",
    client_id: OPENCODE_DEVICE_CLIENT_ID,
  }).toString();
  const response = await fetchImpl(`${server}/auth/oauth/revoke`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(`OpenCode token revocation failed with HTTP ${response.status}`);
  }
}

function isOpenCodeAccountCredential(value: unknown): value is OpenCodeAccountCredential {
  if (!isRecord(value)) return false;
  if (value.type !== "oauth") return false;
  if (typeof value.access !== "string" || typeof value.refresh !== "string") return false;
  if (typeof value.expires !== "number" || !Number.isFinite(value.expires)) return false;
  if (value.metadata !== undefined && !isRecord(value.metadata)) return false;
  return true;
}

function isApiKeyCredential(value: unknown): value is ApiKeyCredential {
  return isRecord(value) && value.type === "api_key" && (value.key === undefined || typeof value.key === "string");
}

function readAuthData(authPath: string): Record<string, unknown> {
  if (!existsSync(authPath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(authPath, "utf8"));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAuthData(authPath: string, data: Record<string, unknown>): void {
  mkdirSync(dirname(authPath), { recursive: true, mode: 0o700 });
  const tempPath = `${authPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  renameSync(tempPath, authPath);
  chmodSync(authPath, 0o600);
}

export function storeOpenCodeAccountCredential(authPath: string, credential: OpenCodeAccountCredential): void {
  const data = readAuthData(authPath);
  data[OPENCODE_PROVIDER_ID] = credential;
  data[OPENCODE_GO_PROVIDER_ID] = credential;
  writeAuthData(authPath, data);
}

export function removeOpenCodeAccountCredentials(authPath: string): OpenCodeAccountCredential | undefined {
  const data = readAuthData(authPath);
  const removed = isOpenCodeAccountCredential(data[OPENCODE_PROVIDER_ID])
    ? data[OPENCODE_PROVIDER_ID]
    : isOpenCodeAccountCredential(data[OPENCODE_GO_PROVIDER_ID])
      ? data[OPENCODE_GO_PROVIDER_ID]
      : undefined;
  delete data[OPENCODE_PROVIDER_ID];
  delete data[OPENCODE_GO_PROVIDER_ID];
  writeAuthData(authPath, data);
  return removed;
}

export function readOpenCodeAccountCredential(authPath: string): OpenCodeAccountCredential | undefined {
  const data = readAuthData(authPath);
  for (const providerId of OPENCODE_PROVIDER_IDS) {
    const entry = data[providerId];
    if (isOpenCodeAccountCredential(entry)) return entry;
  }
  return undefined;
}

export function readOpenCodeStoredCredential(
  authPath: string,
): { providerId: OpenCodeProviderId; credential: Credential } | undefined {
  const data = readAuthData(authPath);
  for (const providerId of OPENCODE_PROVIDER_IDS) {
    const entry = data[providerId];
    if (isOpenCodeAccountCredential(entry) || isApiKeyCredential(entry)) {
      return { providerId, credential: entry };
    }
  }
  return undefined;
}

function siblingProviderId(providerId: OpenCodeProviderId): OpenCodeProviderId {
  return providerId === OPENCODE_PROVIDER_ID ? OPENCODE_GO_PROVIDER_ID : OPENCODE_PROVIDER_ID;
}

function readSiblingCredential(
  authPath: string,
  providerId: OpenCodeProviderId,
  current: OpenCodeAccountCredential,
): OpenCodeAccountCredential | undefined {
  const data = readAuthData(authPath);
  const sibling = data[siblingProviderId(providerId)];
  if (!isOpenCodeAccountCredential(sibling)) return undefined;
  if (sibling.access === current.access && sibling.refresh === current.refresh) return undefined;
  if (sibling.expires <= current.expires) return undefined;
  return sibling;
}

function updateStoredCredentialEntry(
  authPath: string,
  providerId: OpenCodeProviderId,
  credential: OpenCodeAccountCredential,
): void {
  const data = readAuthData(authPath);
  data[providerId] = credential;
  writeAuthData(authPath, data);
}

function orgHeaders(credential: OpenCodeAccountCredential): Record<string, string> | undefined {
  const orgID = credential.metadata?.orgID;
  return typeof orgID === "string" && orgID.length > 0 ? { "x-org-id": orgID } : undefined;
}

export async function fetchOpenCodeConsoleModelAvailability(options: {
  accessToken: string;
  orgID?: string;
  server?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<Record<string, string[]>> {
  const server = resolveOpenCodeConsoleUrl(options.server);
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const headers: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${options.accessToken}`,
  };
  if (options.orgID) headers["x-org-id"] = options.orgID;
  const response = await fetchImpl(`${server}/api/v1/models`, {
    method: "GET",
    headers,
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(`OpenCode model list request failed with HTTP ${response.status}`);
  }
  const payload = await readJsonBody(response);
  if (!isRecord(payload)) throw new Error("Invalid OpenCode model list response");
  const availability: Record<string, string[]> = {};
  for (const [providerId, value] of Object.entries(payload)) {
    if (!isRecord(value) || !isRecord(value.models)) continue;
    availability[providerId] = Object.keys(value.models).filter((id) => id.length > 0);
  }
  return availability;
}

interface ModelsStoreData {
  [providerId: string]: {
    models?: unknown;
    checkedAt?: number;
  };
}

function resolveAgentDir(agentDir?: string): string {
  return (
    agentDir ??
    process.env.PI_CODING_AGENT_DIR?.trim() ??
    process.env.FA_CODING_AGENT_DIR?.trim() ??
    join(homedir(), ".fa", "agent")
  );
}

function readModelsStore(agentDir: string): ModelsStoreData {
  const storePath = join(agentDir, MODELS_STORE_FILE);
  if (!existsSync(storePath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(storePath, "utf8"));
    return isRecord(parsed) ? (parsed as ModelsStoreData) : {};
  } catch {
    return {};
  }
}

function writeModelsStoreEntry(agentDir: string, providerId: string, models: readonly Model<Api>[]): void {
  const storePath = join(agentDir, MODELS_STORE_FILE);
  const store = readModelsStore(agentDir);
  store[providerId] = { models, checkedAt: Date.now() };
  mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
}

function readCachedModels(agentDir: string, providerId: string): Model<Api>[] | undefined {
  const entry = readModelsStore(agentDir)[providerId];
  if (!entry || !Array.isArray(entry.models)) return undefined;
  return entry.models.filter(
    (item): item is Model<Api> => isRecord(item) && typeof item.id === "string" && item.provider === providerId,
  );
}

export function pickOpenCodeDefaultModel(availability?: Record<string, string[]>): string | undefined {
  const models = opencodeProvider().getModels();
  const allowedIds = availability?.[OPENCODE_PROVIDER_ID];
  if (allowedIds && allowedIds.length > 0) {
    const allowed = new Set(allowedIds);
    const matched = models.find((model) => allowed.has(model.id));
    if (matched) return matched.id;
  }
  return models[0]?.id;
}

export interface CreateOpenCodeProviderOptions {
  agentDir?: string;
  fetchFn?: typeof fetch;
  server?: string;
}

function createOpenCodeApiKeyAuth(
  providerId: OpenCodeProviderId,
  authPath: string,
  options: CreateOpenCodeProviderOptions,
): ApiKeyAuth {
  return {
    name: "OpenCode API key",
    login: async (interaction) => {
      interaction.signal.throwIfAborted();
      const key = await interaction.prompt({ type: "secret", message: "Enter OpenCode API key" });
      interaction.signal.throwIfAborted();
      return { type: "api_key", key };
    },
    resolve: async ({ ctx, credential, signal }): Promise<AuthResult | undefined> => {
      signal.throwIfAborted();
      if (credential?.key) {
        return { auth: { apiKey: credential.key }, env: credential.env, source: "stored credential" };
      }
      const envKey = await ctx.env("OPENCODE_API_KEY");
      signal.throwIfAborted();
      if (envKey) return { auth: { apiKey: envKey }, source: "OPENCODE_API_KEY" };

      const sharedEntry = readSiblingStoredCredential(authPath, providerId);
      if (!sharedEntry) return undefined;
      const { credential: sharedCredential, providerId: sourceProviderId } = sharedEntry;
      if (sharedCredential.type === "api_key") {
        return sharedCredential.key
          ? { auth: { apiKey: sharedCredential.key }, env: sharedCredential.env, source: "stored credential" }
          : undefined;
      }
      const accountCredential = sharedCredential as OpenCodeAccountCredential;
      let active = accountCredential;
      if (accountCredential.expires - REFRESH_SKEW_MS <= Date.now()) {
        try {
          active = await refreshOpenCodeCredential(accountCredential, {
            server: options.server,
            fetchFn: options.fetchFn,
            signal,
          });
          updateStoredCredentialEntry(authPath, sourceProviderId, active);
        } catch (error) {
          if (error instanceof OpenCodeSignedOutError) {
            const sibling = readSiblingCredential(authPath, sourceProviderId, accountCredential);
            if (!sibling) return undefined;
            active = sibling;
          } else {
            return undefined;
          }
        }
      }
      return {
        auth: { apiKey: active.access, headers: orgHeaders(active) },
        source: "OpenCode account",
      };
    },
  };
}

function readSiblingStoredCredential(
  authPath: string,
  providerId: OpenCodeProviderId,
): { providerId: OpenCodeProviderId; credential: Credential } | undefined {
  const data = readAuthData(authPath);
  const candidates = [siblingProviderId(providerId), providerId];
  for (const candidate of candidates) {
    const entry = data[candidate];
    if (isOpenCodeAccountCredential(entry) || isApiKeyCredential(entry)) {
      return { providerId: candidate, credential: entry };
    }
  }
  return undefined;
}

function createOpenCodeAccountOAuth(
  providerId: OpenCodeProviderId,
  authPath: string,
  options: CreateOpenCodeProviderOptions,
): OAuthAuth {
  return {
    name: OPENCODE_ACCOUNT_AUTH_NAME,
    loginLabel: "Sign in with OpenCode account",
    signedInLabel: "Logged in to OpenCode",
    login: async (interaction) => {
      return runOpenCodeDeviceLogin({
        server: options.server,
        fetchFn: options.fetchFn,
        signal: interaction.signal,
        onDeviceCode: (info) => {
          interaction.notify({
            type: "device_code",
            userCode: info.userCode,
            verificationUri: info.verificationUri,
            intervalSeconds: info.intervalSeconds,
            expiresInSeconds: info.expiresInSeconds,
          });
        },
      });
    },
    refresh: async (credential, signal) => {
      const accountCredential = credential as OpenCodeAccountCredential;
      try {
        return await refreshOpenCodeCredential(accountCredential, {
          server: options.server,
          fetchFn: options.fetchFn,
          signal,
        });
      } catch (error) {
        if (error instanceof OpenCodeSignedOutError) {
          const sibling = readSiblingCredential(authPath, providerId, accountCredential);
          if (sibling) return sibling;
        }
        throw error;
      }
    },
    toAuth: async (credential): Promise<ModelAuth> => {
      const accountCredential = credential as OpenCodeAccountCredential;
      return { apiKey: accountCredential.access, headers: orgHeaders(accountCredential) };
    },
  };
}

export function createOpenCodeProvider(
  providerId: OpenCodeProviderId,
  options: CreateOpenCodeProviderOptions = {},
): Provider {
  const base = (providerId === OPENCODE_PROVIDER_ID ? opencodeProvider() : opencodeGoProvider()) as unknown as Provider;
  const agentDir = resolveAgentDir(options.agentDir);
  const authPath = join(agentDir, "auth.json");
  const server = options.server;
  const baseModels = base.getModels();
  let currentModels: readonly Model<Api>[] = readCachedModels(agentDir, providerId) ?? baseModels;

  const apiKeyAuth = createOpenCodeApiKeyAuth(providerId, authPath, { ...options, agentDir });
  const oauthAuth = createOpenCodeAccountOAuth(providerId, authPath, { ...options, agentDir });

  return {
    ...base,
    auth: { apiKey: apiKeyAuth, oauth: oauthAuth },
    getModels: () => currentModels,
    getAllModels: () => currentModels,
    refreshModels: async (context) => {
      const credential = context.credential;
      if (!credential || !context.allowNetwork) return;
      const accessToken = credential.type === "oauth" ? credential.access : credential.key;
      if (!accessToken) return;
      const orgID = credential.type === "oauth" ? (credential.metadata as OpenCodeAccountMetadata | undefined)?.orgID : undefined;
      try {
        const availability = await fetchOpenCodeConsoleModelAvailability({
          accessToken,
          orgID,
          server,
          fetchFn: options.fetchFn,
          signal: context.signal,
        });
        const allowedIds = availability[providerId];
        if (allowedIds !== undefined) {
          const allowed = new Set(allowedIds);
          currentModels = baseModels.filter((model) => allowed.has(model.id));
        } else if (providerId === OPENCODE_GO_PROVIDER_ID) {
          currentModels = [];
        } else {
          currentModels = baseModels;
        }
        writeModelsStoreEntry(agentDir, providerId, currentModels);
        await context.publish({
          persist: { models: currentModels, checkedAt: Date.now() },
          update: () => {},
        });
      } catch {
        // Keep cached or bundled models when the Console catalog is unreachable.
      }
    },
  };
}

export function getOpenCodeAccountOrgID(credential: OpenCodeAccountCredential): string | undefined {
  return credential.metadata?.orgID;
}
