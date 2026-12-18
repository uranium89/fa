import {
  createProvider,
  envApiKeyAuth,
  type Model,
  type OpenAICompletionsCompat,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

export const FPT_PROVIDER_ID = "fpt";
export const FPT_PROVIDER_NAME = "FPT AI Factory";
export const DEFAULT_FPT_BASE_URL = "https://mkp-api.fptcloud.com/v1";

export const FPT_DEFAULT_COMPAT: OpenAICompletionsCompat = {
  supportsDeveloperRole: false,
  maxTokensField: "max_tokens",
  supportsUsageInStreaming: true,
};

interface RawFptModel {
  id: string;
  object?: string;
  owned_by?: string;
  context_window?: number;
  max_tokens?: number;
}

export function resolveFptBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.FPT_BASE_URL?.trim();
  const base = configured && configured.length > 0 ? configured : DEFAULT_FPT_BASE_URL;
  return base.replace(/\/+$/, "");
}

function inferReasoningSupport(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes("r1") ||
    lower.includes("thinking") ||
    lower.includes("reason") ||
    lower.includes("qwq") ||
    lower.includes("qwen3") ||
    lower.includes("glm-4.5") ||
    lower.includes("glm-4.6") ||
    lower.includes("glm-5")
  );
}

function inferInputModalities(modelId: string): ("text" | "image")[] {
  const lower = modelId.toLowerCase();
  if (lower.includes("-vl") || lower.includes("vision")) {
    return ["text", "image"];
  }
  return ["text"];
}

function isRawFptModel(value: unknown): value is RawFptModel {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<RawFptModel>;
  return typeof candidate.id === "string" && candidate.id.trim().length > 0;
}

export function parseFptModelsResponse(payload: unknown, baseUrl: string): Model<"openai-completions">[] {
  if (typeof payload !== "object" || payload === null || !("data" in payload) || !Array.isArray(payload.data)) {
    throw new Error("Invalid FPT models response: expected { data: [...] }");
  }

  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  const models: Model<"openai-completions">[] = [];

  for (const item of payload.data) {
    if (!isRawFptModel(item)) continue;
    const contextWindow =
      typeof item.context_window === "number" && item.context_window > 0 ? item.context_window : 128_000;
    const maxTokens = typeof item.max_tokens === "number" && item.max_tokens > 0 ? item.max_tokens : 8_192;

    models.push({
      id: item.id,
      name: item.id,
      api: "openai-completions",
      provider: FPT_PROVIDER_ID,
      baseUrl: normalizedBaseUrl,
      reasoning: inferReasoningSupport(item.id),
      input: inferInputModalities(item.id),
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow,
      maxTokens,
      compat: { ...FPT_DEFAULT_COMPAT },
    });
  }

  return models;
}

export interface FetchFptModelsOptions {
  baseUrl?: string;
  apiKey?: string;
  signal: AbortSignal;
  fetchFn?: typeof fetch;
}

export async function fetchFptModels(options: FetchFptModelsOptions): Promise<Model<"openai-completions">[]> {
  const baseUrl = (options.baseUrl ?? resolveFptBaseUrl()).replace(/\/+$/, "");
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const headers: Record<string, string> = {
    accept: "application/json",
  };
  if (options.apiKey) {
    headers.authorization = `Bearer ${options.apiKey}`;
  }

  const response = await fetchImpl(`${baseUrl}/models`, {
    method: "GET",
    headers,
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`FPT models request failed with HTTP ${response.status}`);
  }

  const json: unknown = await response.json();
  return parseFptModelsResponse(json, baseUrl);
}

export interface CreateFptProviderOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export function createFptProvider(options: CreateFptProviderOptions = {}): Provider<"openai-completions"> {
  const defaultBaseUrl = (options.baseUrl ?? resolveFptBaseUrl()).replace(/\/+$/, "");

  return createProvider({
    id: FPT_PROVIDER_ID,
    name: FPT_PROVIDER_NAME,
    baseUrl: defaultBaseUrl,
    auth: {
      apiKey: envApiKeyAuth("FPT AI Factory API key", ["FPT_API_KEY"]),
    },
    models: [],
    api: openAICompletionsApi(),
    fetchModels: async (context) => {
      const apiKey =
        context.credential?.type === "api_key"
          ? context.credential.key
          : context.credential?.type === "oauth"
            ? context.credential.access
            : process.env.FPT_API_KEY;
      const baseUrl = (context.baseUrl ?? defaultBaseUrl).replace(/\/+$/, "");
      return fetchFptModels({
        baseUrl,
        apiKey,
        signal: context.signal,
        fetchFn: options.fetchFn,
      });
    },
  });
}
