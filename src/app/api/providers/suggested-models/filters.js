// Free OpenCode models that don't use the "-free" id suffix
const KNOWN_FREE_OPENCODE_MODELS = ["big-pickle"];

export const FILTERS = {
  "openrouter-free": (models) =>
    models
      .filter(
        (m) =>
          m.pricing?.prompt === "0" &&
          m.pricing?.completion === "0" &&
          m.context_length >= 200000
      )
      .map((m) => ({ id: m.id, name: m.name, contextLength: m.context_length }))
      .sort((a, b) => b.contextLength - a.contextLength),

  "opencode-free": (models) =>
    models
      .filter((m) => m.id?.endsWith("-free") || KNOWN_FREE_OPENCODE_MODELS.includes(m.id))
      .map((m) => ({ id: m.id, name: m.id })),

  // models.dev returns a large catalog; keep only mimo models
  "mimo-free": (models) =>
    (Array.isArray(models) ? models : [])
      .filter((m) => m.id?.startsWith("mimo") || m.name?.toLowerCase().includes("mimo"))
      .map((m) => ({ id: m.id, name: m.name || m.id })),
  openai: (models) =>
    models
      .map((m) => {
        const id = m?.id || m?.model || m?.name;
        if (!id) return null;
        return {
          id,
          name: m?.name || m?.displayName || m?.display_name || m?.metadata?.display_name || id,
          contextLength: m?.contextLength || m?.context_length || m?.max_model_len || m?.metadata?.limits?.max_context_length,
          capabilities: m?.capabilities || m?.metadata?.capabilities,
          pricing: m?.pricing || m?.metadata?.pricing,
          description: m?.description || m?.metadata?.description,
        };
      })
      .filter(Boolean),
};
