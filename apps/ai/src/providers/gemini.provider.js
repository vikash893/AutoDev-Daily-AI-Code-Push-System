import { GoogleGenerativeAI } from "@google/generative-ai";

export async function generateWithGemini({ system, user, model, maxTokens = 4096, apiKey }) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const resolvedModel =
    model && model !== "default" && model !== "mock-v1"
      ? model
      : process.env.GEMINI_MODEL || "gemini-2.0-flash";

  const generativeModel = genAI.getGenerativeModel({
    model: resolvedModel,
    systemInstruction: system,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.2,
      maxOutputTokens: maxTokens,
    },
  });

  const result = await generativeModel.generateContent(user);
  const response = result.response;
  const usageMeta = response.usageMetadata;

  return {
    text: response.text(),
    provider: "gemini",
    model: resolvedModel,
    usage: usageMeta
      ? {
          inputTokens: usageMeta.promptTokenCount ?? 0,
          outputTokens: usageMeta.candidatesTokenCount ?? 0,
        }
      : null,
  };
}
