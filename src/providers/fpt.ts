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
export const DEFAULT_FPT_BASE_URL = "https://token-api.fpt.ai/v1";

export const FPT_DEFAULT_COMPAT: OpenAICompletionsCompat = {
  supportsStore: false,
  supportsDeveloperRole: false,
  supportsReasoningEffort: false,
  maxTokensField: "max_tokens",
  supportsUsageInStreaming: true,
};

interface RawFptModel {
  id: string;
  object?: string;
  owned_by?: string;
  context_window?: number;
  context_length?: number;
  max_tokens?: number;
  architecture?: {
    input_modalities?: unknown;
    output_modalities?: unknown;
  };
  top_provider?: {
    context_length?: number;
    max_completion_tokens?: number;
  };
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  };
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
    lower.includes("deepseek") ||
    lower.includes("kimi") ||
    lower.includes("glm-4.5") ||
    lower.includes("glm-4.6") ||
    lower.includes("glm-5")
  );
}

function inferInputModalities(item: RawFptModel): ("text" | "image")[] {
  const raw = item.architecture?.input_modalities;
  if (Array.isArray(raw)) {
    const out: ("text" | "image")[] = [];
    if (raw.includes("text")) out.push("text");
    if (raw.includes("image")) out.push("image");
    if (out.length > 0) {
      if (!out.includes("text")) out.unshift("text");
      return out;
    }
  }
  const lower = item.id.toLowerCase();
  if (lower.includes("-vl") || lower.includes("vision")) {
    return ["text", "image"];
  }
  return ["text"];
}

function isNonChatModel(item: RawFptModel): boolean {
  const lower = item.id.toLowerCase();
  if (
    lower.includes("embedding") ||
    lower.includes("rerank") ||
    lower.includes(".tts") ||
    lower.includes("-e5-")
  ) {
    return true;
  }
  if (
    typeof item.top_provider?.max_completion_tokens === "number" &&
    item.top_provider.max_completion_tokens <= 1
  ) {
    return true;
  }
  if (typeof item.context_length === "number" && item.context_length <= 512) {
    return true;
  }
  const outMod = item.architecture?.output_modalities;
  if (Array.isArray(outMod) && outMod.length > 0 && !outMod.includes("text")) {
    return true;
  }
  return false;
}

function parsePerMillionPrice(raw: string | number | undefined): number {
  if (raw === undefined) return 0;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number((num * 1_000_000).toFixed(6));
}

function positiveOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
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
    if (!isRawFptModel(item) || isNonChatModel(item)) continue;
    const contextWindow =
      positiveOrUndefined(item.context_length) ??
      positiveOrUndefined(item.top_provider?.context_length) ??
      positiveOrUndefined(item.context_window) ??
      128_000;
    const maxTokens =
      positiveOrUndefined(item.top_provider?.max_completion_tokens) ??
      positiveOrUndefined(item.max_tokens) ??
      8_192;

    models.push({
      id: item.id,
      name: item.id,
      api: "openai-completions",
      provider: FPT_PROVIDER_ID,
      baseUrl: normalizedBaseUrl,
      reasoning: inferReasoningSupport(item.id),
      input: inferInputModalities(item),
      cost: {
        input: parsePerMillionPrice(item.pricing?.prompt),
        output: parsePerMillionPrice(item.pricing?.completion),
        cacheRead: 0,
        cacheWrite: 0,
      },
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

  let response = await fetchImpl(`${baseUrl}/models`, {
    method: "GET",
    headers,
    signal: options.signal,
  });

  if ((response.status === 401 || response.status === 403) && options.apiKey) {
    response = await fetchImpl(`${baseUrl}/models`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: options.signal,
    });
  }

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
