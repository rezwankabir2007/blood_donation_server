import { CHATBOT_INSTRUCTIONS, ChatProviderError } from "./openai-chat-provider.js";

export { ChatProviderError };

// Google's official OpenAI-compatible endpoint for the Generative Language API.
const GEMINI_CHAT_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

function parseEventFrame(frame) {
  const data = frame
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (!data) return null;
  if (data === "[DONE]") return { done: true };
  try {
    return JSON.parse(data);
  } catch {
    throw new ChatProviderError("The AI provider returned an invalid event.");
  }
}

/**
 * Lifeline Guide provider backed by Google Gemini through its published
 * OpenAI-compatible chat completions API. Emits the same delta/usage event
 * contract as the OpenAI provider so the streaming route is provider-agnostic.
 */
export function createGeminiChatProvider({
  apiKey,
  model,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) throw new Error("A Gemini API key is required.");
  if (!model) throw new Error("A Gemini model must be configured.");
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required.");
  }

  return {
    async *stream({ messages, signal }) {
      let response;
      try {
        response = await fetchImpl(GEMINI_CHAT_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: CHATBOT_INSTRUCTIONS },
              ...messages,
            ],
            max_tokens: 800,
            stream: true,
            stream_options: { include_usage: true },
          }),
          signal,
        });
      } catch (error) {
        if (error?.name === "AbortError" || error?.name === "TimeoutError") {
          throw error;
        }
        throw new ChatProviderError("The AI provider could not be reached.");
      }

      if (!response.ok) {
        throw new ChatProviderError(
          "The AI provider rejected the request.",
          response.status,
        );
      }
      if (!response.body) {
        throw new ChatProviderError("The AI provider returned no response stream.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      let producedText = false;
      let usage = null;

      const handleFrame = function* (frame) {
        const event = parseEventFrame(frame);
        if (!event) return;
        if (event.done) {
          finished = true;
          return;
        }
        const choice = event?.choices?.[0];
        if (typeof choice?.delta?.content === "string" && choice.delta.content) {
          producedText = true;
          yield { type: "delta", text: choice.delta.content };
        }
        // finish_reason does not end the stream: with include_usage the
        // usage frame follows it, and only [DONE] (or EOF) terminates.
        if (event?.usage) {
          usage = {
            inputTokens: Number.isInteger(event.usage.prompt_tokens)
              ? event.usage.prompt_tokens
              : null,
            outputTokens: Number.isInteger(event.usage.completion_tokens)
              ? event.usage.completion_tokens
              : null,
          };
        }
        if (event?.error) {
          throw new ChatProviderError("The AI provider could not complete the response.");
        }
      };

      try {
        while (!finished) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1 && !finished) {
            yield* handleFrame(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
          }
          if (done) break;
        }

        if (!finished && buffer.trim()) {
          yield* handleFrame(buffer);
        }
      } finally {
        // Gemini keeps the connection open after [DONE]; stop reading it.
        reader.cancel().catch(() => {});
        reader.releaseLock();
      }

      if (!producedText) {
        throw new ChatProviderError("The AI provider returned an incomplete response.");
      }
      if (usage) yield { type: "usage", ...usage };
    },
  };
}
