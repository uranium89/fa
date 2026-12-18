import { describe, expect, it, vi } from "vitest";
import {
  createFptProvider,
  DEFAULT_FPT_BASE_URL,
  FPT_PROVIDER_ID,
  parseFptModelsResponse,
  resolveFptBaseUrl,
} from "../../src/providers/fpt.js";

describe("FPT AI Factory Serverless Inference provider (Unit + Contract)", () => {
  it("resolves default FPT base URL to token-api.fpt.ai and normalizes trailing slashes", () => {
    expect(DEFAULT_FPT_BASE_URL).toBe("https://token-api.fpt.ai/v1");
    expect(resolveFptBaseUrl({})).toBe("https://token-api.fpt.ai/v1");
    expect(resolveFptBaseUrl({ FPT_BASE_URL: "https://mkp-api.fptcloud.com/v1/" })).toBe(
      "https://mkp-api.fptcloud.com/v1",
    );
  });

  it("parses real token-api.fpt.ai /v1/models schema and filters out embedding/TTS/reranker models", () => {
    const payload = {
      data: [
        {
          id: "DeepSeek-V4.1-Flash",
          context_length: 1048576,
          architecture: { input_modalities: ["image", "text"], output_modalities: ["text"] },
          top_provider: { context_length: 1048576, max_completion_tokens: 393216 },
          pricing: { prompt: "0.00000028", completion: "0.00000120", image: "0" },
        },
        {
          id: "Alibaba:Qwen3.7-Text-Embedding",
          context_length: 131072,
          top_provider: { context_length: 131072, max_completion_tokens: 0 },
        },
        {
          id: "FPT.TTS-pro",
          top_provider: { max_completion_tokens: 0 },
        },
        {
          id: "bge-reranker-v2-m3",
          top_provider: { max_completion_tokens: 0 },
        },
        {
          id: "multilingual-e5-large",
          context_length: 512,
          top_provider: { context_length: 512, max_completion_tokens: 1024 },
        },
      ],
    };

    const models = parseFptModelsResponse(payload, DEFAULT_FPT_BASE_URL);
    expect(models.map((m) => m.id)).toEqual(["DeepSeek-V4.1-Flash"]);
    const ds = models[0]!;
    expect(ds.baseUrl).toBe("https://token-api.fpt.ai/v1");
    expect(ds.contextWindow).toBe(1048576);
    expect(ds.maxTokens).toBe(393216);
    expect(ds.input).toEqual(["text", "image"]);
    expect(ds.cost.input).toBeCloseTo(0.28);
    expect(ds.cost.output).toBeCloseTo(1.2);
    expect(ds.compat).toMatchObject({
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
    });
  });

  it("parses OpenAI-compatible /v1/models payload with conservative compat flags", () => {
    const payload = {
      object: "list",
      data: [
        { id: "Qwen3-Coder-480B-A35B-Instruct", object: "model", owned_by: "fpt", context_window: 262144 },
        { id: "DeepSeek-R1", object: "model", owned_by: "fpt" },
        { id: "Qwen2.5-VL-72B-Instruct", object: "model", owned_by: "fpt" },
      ],
    };

    const models = parseFptModelsResponse(payload, DEFAULT_FPT_BASE_URL);
    expect(models).toHaveLength(3);

    const coder = models.find((m) => m.id === "Qwen3-Coder-480B-A35B-Instruct");
    expect(coder).toBeDefined();
    expect(coder?.provider).toBe(FPT_PROVIDER_ID);
    expect(coder?.api).toBe("openai-completions");
    expect(coder?.baseUrl).toBe(DEFAULT_FPT_BASE_URL);
    expect(coder?.contextWindow).toBe(262144);
    expect(coder?.compat).toMatchObject({
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      supportsUsageInStreaming: true,
    });

    const r1 = models.find((m) => m.id === "DeepSeek-R1");
    expect(r1?.reasoning).toBe(true);

    const vl = models.find((m) => m.id === "Qwen2.5-VL-72B-Instruct");
    expect(vl?.input).toEqual(["text", "image"]);
  });

  it("rejects malformed /v1/models payloads", () => {
    expect(() => parseFptModelsResponse({ nope: true }, DEFAULT_FPT_BASE_URL)).toThrow(
      /Invalid FPT models response/,
    );
  });

  it("fetches and publishes models via Pi createProvider refreshModels contract", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(`${DEFAULT_FPT_BASE_URL}/models`);
      expect((init?.headers as Record<string, string>)?.authorization).toBe("Bearer fpt-test-key");
      return new Response(
        JSON.stringify({
          object: "list",
          data: [{ id: "Qwen3-32B", object: "model" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const provider = createFptProvider({ fetchFn: fetchMock as unknown as typeof fetch });
    expect(provider.id).toBe("fpt");
    expect(provider.auth.apiKey?.login).toBeTypeOf("function");

    const publications: Array<{ persist?: unknown; update?: () => void }> = [];
    await provider.refreshModels?.({
      allowNetwork: true,
      credential: { type: "api_key", key: "fpt-test-key" },
      signal: AbortSignal.timeout(5000),
      publish: async (pub) => {
        publications.push(pub);
        pub.update?.();
        return true;
      },
    });

    expect(publications).toHaveLength(1);
    expect(provider.getModels().map((m) => m.id)).toEqual(["Qwen3-32B"]);
  });

  it("falls back to unauthenticated /v1/models when bearer check returns 401", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: "DeepSeek-V4.1-Flash", context_length: 1048576 }] }), {
          status: 200,
        }),
      );

    const provider = createFptProvider({ fetchFn: fetchMock as unknown as typeof fetch });
    await provider.refreshModels?.({
      allowNetwork: true,
      credential: { type: "api_key", key: "bad-key" },
      signal: AbortSignal.timeout(5000),
      publish: async (pub) => {
        pub.update?.();
        return true;
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(provider.getModels().map((m) => m.id)).toEqual(["DeepSeek-V4.1-Flash"]);
  });
});
