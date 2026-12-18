import { describe, expect, it, vi } from "vitest";
import {
  createFptProvider,
  DEFAULT_FPT_BASE_URL,
  FPT_PROVIDER_ID,
  parseFptModelsResponse,
  resolveFptBaseUrl,
} from "../../src/providers/fpt.js";

describe("FPT AI Factory Serverless Inference provider (Unit + Contract)", () => {
  it("resolves default FPT base URL and normalizes trailing slashes", () => {
    expect(resolveFptBaseUrl({})).toBe(DEFAULT_FPT_BASE_URL);
    expect(resolveFptBaseUrl({ FPT_BASE_URL: "https://token-api.fpt.ai/v1/" })).toBe(
      "https://token-api.fpt.ai/v1",
    );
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
});
