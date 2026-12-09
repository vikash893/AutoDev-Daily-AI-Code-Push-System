import OpenAI from "openai";

export async function generateWithOpenAI({ system, user, model, maxTokens = 4096, apiKey }) {
  const client = new OpenAI({ apiKey });
  const resolvedModel = model && model !== "default" ? model : process.env.OPENAI_MODEL || "gpt-4o-mini";

  const completion = await client.chat.completions.create({
    model: resolvedModel,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    max_tokens: maxTokens,
    response_format: { type: "json_object" },
  });

  const text = completion.choices?.[0]?.message?.content || "";
  return {
    text,
    provider: "openai",
    model: completion.model || resolvedModel,
    usage: completion.usage
      ? {
          inputTokens: completion.usage.prompt_tokens ?? 0,
          outputTokens: completion.usage.completion_tokens ?? 0,
        }
      : null,
  };
}
