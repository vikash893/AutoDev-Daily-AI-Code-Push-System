import Anthropic from "@anthropic-ai/sdk";

export async function generateWithAnthropic({ system, user, model, maxTokens = 4096, apiKey }) {
  const client = new Anthropic({ apiKey });
  const resolvedModel = model && model !== "default" ? model : process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-latest";

  const message = await client.messages.create({
    model: resolvedModel,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
  });

  const textBlock = (message.content || []).find((block) => block.type === "text");
  return {
    text: textBlock?.text || "",
    provider: "anthropic",
    model: message.model || resolvedModel,
    usage: message.usage
      ? {
          inputTokens: message.usage.input_tokens ?? 0,
          outputTokens: message.usage.output_tokens ?? 0,
        }
      : null,
  };
}
