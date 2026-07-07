import { describe, expect, it, vi } from "vitest";

// proxyAwareFetch wraps globalThis.fetch; mock it directly so the usage
// fetcher is exercised without real network. vi.mock is auto-hoisted.
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import REGISTRY from "../../open-sse/providers/registry/index.js";
import { PROVIDERS, PROVIDER_MODELS } from "../../open-sse/providers/index.js";
import { DefaultExecutor } from "../../open-sse/executors/default.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { PROVIDER_PRICING, getPricingForModel } from "../../open-sse/providers/pricing.js";
import { FILTERS } from "../../src/app/api/providers/suggested-models/filters.js";
import { USAGE_SUPPORTED_PROVIDERS, USAGE_APIKEY_PROVIDERS } from "../../src/shared/constants/providers.js";
import { getNeuralwattUsage } from "../../open-sse/services/usage/misc.js";
import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
describe("Neuralwatt provider", () => {
  const neuralwatt = REGISTRY.find((e) => e.id === "neuralwatt");

  it("is registered as an OpenAI-compatible apikey provider", () => {
    expect(neuralwatt).toBeDefined();
    expect(neuralwatt.category).toBe("apikey");
    expect(neuralwatt.alias).toBe("neuralwatt");
    expect(neuralwatt.aliases).toContain("nw");
    expect(neuralwatt.transport.baseUrl).toBe("https://api.neuralwatt.com/v1/chat/completions");
    expect(neuralwatt.transport.validateUrl).toBe("https://api.neuralwatt.com/v1/models");
  });

  it("enables dynamic model discovery and passthrough", () => {
    expect(neuralwatt.modelsFetcher).toMatchObject({
      url: "https://api.neuralwatt.com/v1/models",
      type: "openai",
    });
    expect(neuralwatt.passthroughModels).toBe(true);
  });

  it("builds into the runtime PROVIDERS map with the openai format default", () => {
    expect(PROVIDERS.neuralwatt).toBeDefined();
    expect(PROVIDERS.neuralwatt.format).toBe("openai");
    expect(PROVIDERS.neuralwatt.baseUrl).toBe("https://api.neuralwatt.com/v1/chat/completions");
    expect(PROVIDERS.neuralwatt.thinkingFormat).toBe("openai");
  });

  it("exposes its seed models", () => {
    const ids = (PROVIDER_MODELS.neuralwatt || []).map((m) => m.id);
    expect(ids).toContain("glm-5.2");
    expect(ids).toContain("qwen3.6-35b");
    expect(ids).toContain("kimi-k2.6");
    expect(ids).toContain("qwen3.5-397b");
    expect(ids).toContain("kimi-k2.7-code");
  });

  it("routes through the default OpenAI-compatible executor (URL + bearer auth)", () => {
    const executor = new DefaultExecutor("neuralwatt");
    const url = executor.buildUrl("glm-5.2", true, 0, {
      apiKey: "sk-test",
      providerSpecificData: {},
    });
    expect(url).toBe("https://api.neuralwatt.com/v1/chat/completions");

    const headers = executor.buildHeaders(
      { apiKey: "sk-test", providerSpecificData: {} },
      true,
    );
    expect(headers.Authorization).toBe("Bearer sk-test");
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("keeps every registry id unique", () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("maps Neuralwatt live-model objects through the openai FILTER", () => {
    const filter = FILTERS.openai;
    expect(filter).toBeDefined();
    const sample = [
      {
        id: "glm-5.2",
        max_model_len: 1048560,
        metadata: {
          display_name: "GLM-5.2",
          limits: { max_context_length: 1048560 },
          capabilities: { reasoning: true },
          pricing: { input_per_million: 1.45 },
        },
      },
    ];
    const mapped = filter(sample);
    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toMatchObject({ id: "glm-5.2", name: "GLM-5.2", contextLength: 1048560 });
    expect(mapped[0].capabilities.reasoning).toBe(true);
    expect(mapped[0].pricing.input_per_million).toBe(1.45);
  });

  it("resolves Neuralwatt-specific capabilities from live /v1/models metadata", () => {
    expect(getCapabilitiesForModel("neuralwatt", "glm-5.2")).toMatchObject({
      reasoning: true,
      thinkingFormat: "openai",
      contextWindow: 1048560,
    });
    expect(getCapabilitiesForModel("neuralwatt", "qwen3.6-35b-fast")).toMatchObject({
      vision: true,
      reasoning: false,
      thinkingFormat: "openai",
      contextWindow: 131056,
    });
    expect(getCapabilitiesForModel("neuralwatt", "qwen3.5-397b").vision).toBe(false);
  });

  it("resolves Neuralwatt-specific pricing overrides", () => {
    expect(PROVIDER_PRICING.neuralwatt["glm-5.2"]).toBeDefined();
    expect(getPricingForModel("neuralwatt", "glm-5.2")).toMatchObject({
      input: 1.45,
      output: 4.5,
      cached: 0.3625,
    });
    expect(getPricingForModel("neuralwatt", "qwen3.6-35b").cached).toBe(0.0725);
  });

  describe("flex variants (-flex suffix = ~30% lower cost)", () => {
    it("seeds a flex variant for every base model", () => {
      const ids = (PROVIDER_MODELS.neuralwatt || []).map((m) => m.id);
      const base = ["glm-5.2", "glm-5.2-fast", "glm-5.2-short", "glm-5.2-short-fast",
        "qwen3.6-35b", "qwen3.6-35b-fast", "kimi-k2.6", "kimi-k2.6-fast",
        "qwen3.5-397b", "qwen3.5-397b-fast", "kimi-k2.7-code"];
      for (const id of base) {
        expect(ids).toContain(`${id}-flex`);
      }
    });

    it("prices flex at ~70% of base while preserving the 25% cache ratio", () => {
      const base = getPricingForModel("neuralwatt", "glm-5.2");
      const flex = getPricingForModel("neuralwatt", "glm-5.2-flex");
      expect(flex.input).toBeCloseTo(base.input * 0.7, 6);
      expect(flex.output).toBeCloseTo(base.output * 0.7, 6);
      expect(flex.cached).toBeCloseTo(flex.input * 0.25, 6); // cache reads stay 25% of input
      expect(flex.input).toBeLessThan(base.input); // genuinely cheaper
    });

    it("inherits base-model capabilities (flex is pricing-only, not a capability change)", () => {
      const base = getCapabilitiesForModel("neuralwatt", "qwen3.6-35b");
      const flex = getCapabilitiesForModel("neuralwatt", "qwen3.6-35b-flex");
      expect(flex).toMatchObject({ vision: true, reasoning: true, thinkingFormat: "openai", contextWindow: 131056 });
      expect(flex.contextWindow).toBe(base.contextWindow);
      expect(flex.vision).toBe(base.vision);
    });
  });

  describe("quota tracking (energy-accounting)", () => {
    it("opts into the usage system for apikey connections", () => {
      expect(neuralwatt.transport.usage).toMatchObject({ url: "https://api.neuralwatt.com/v1/quota" });
      expect(neuralwatt.features.usage).toBe(true);
      expect(neuralwatt.features.usageApikey).toBe(true);
      expect(USAGE_SUPPORTED_PROVIDERS).toContain("neuralwatt");
      expect(USAGE_APIKEY_PROVIDERS).toContain("neuralwatt");
      // Runtime PROVIDERS map surfaces the usage URL too.
      expect(PROVIDERS.neuralwatt.usage).toMatchObject({ url: "https://api.neuralwatt.com/v1/quota" });
    });

    const energyResponse = () => ({
      balance: { credits_remaining_usd: 32.6774, total_credits_usd: 52.34, credits_used_usd: 19.6626, accounting_method: "energy" },
      limits: { overage_limit_usd: 100, rate_limit_tier: "standard" },
      subscription: {
        plan: "standard", status: "active", current_period_end: "2026-05-11T05:05:25Z",
        kwh_included: 20.0, kwh_used: 13.9023, kwh_remaining: 6.0977, in_overage: false,
      },
      key: { name: "prod", allowance: { limit_usd: 50, spent_usd: 12.5, remaining_usd: 37.5, blocked: false } },
    });

    const jsonResponse = (body, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    });

    it("maps an energy account to kWh + overage(USD) + key-allowance(USD) rows", async () => {
      vi.mocked(proxyAwareFetch).mockResolvedValueOnce(jsonResponse(energyResponse()));
      const out = await getNeuralwattUsage("sk-test");
      expect(out.plan).toBe("Energy (standard)");
      expect(out.quotas["Subscription (kWh)"]).toMatchObject({
        used: 13.9023, total: 20.0, remaining: 6.0977, unit: "kWh",
        resetAt: "2026-05-11T05:05:25Z",
      });
      expect(out.quotas["Overage cap (USD)"]).toMatchObject({ total: 100, unit: "USD", inOverage: false });
      expect(out.quotas["Key allowance (USD)"]).toMatchObject({ used: 12.5, total: 50, remaining: 37.5, unit: "USD" });
      // PAYG credit balance is intentionally NOT surfaced.
      expect(out.quotas["Credits (USD)"]).toBeUndefined();
    });

    it("disables the view for token-priced accounts", async () => {
      const token = energyResponse();
      token.balance.accounting_method = "token";
      vi.mocked(proxyAwareFetch).mockResolvedValueOnce(jsonResponse(token));
      const out = await getNeuralwattUsage("sk-test");
      expect(out.quotas).toBeUndefined();
      expect(out.message).toMatch(/energy-accounting/);
    });

    it("omits overage when no finite cap and omits key allowance when absent", async () => {
      const partial = energyResponse();
      partial.limits.overage_limit_usd = null;
      partial.key.allowance = null;
      vi.mocked(proxyAwareFetch).mockResolvedValueOnce(jsonResponse(partial));
      const out = await getNeuralwattUsage("sk-test");
      expect(out.quotas["Overage cap (USD)"]).toBeUndefined();
      expect(out.quotas["Key allowance (USD)"]).toBeUndefined();
      expect(Object.keys(out.quotas)).toEqual(["Subscription (kWh)"]);
    });

    it("returns an auth message on 401", async () => {
      vi.mocked(proxyAwareFetch).mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401));
      const out = await getNeuralwattUsage("sk-test");
      expect(out.message).toMatch(/invalid or expired/i);
    });
  });
});
