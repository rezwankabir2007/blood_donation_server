export const CHATBOT_INSTRUCTIONS = `You are Lifeline Guide, an AI information assistant for the Lifeline blood-donation community platform.

Reply in the language the user used, including Bengali, English, Banglish, Hindi, Urdu, or Arabic when possible. Be clear about uncertainty and do not invent facts, features, actions, local rules, or sources.

Verified platform information: Lifeline lets people search public donor profiles only when a donor opted in, filter searches by blood group, district, and upazila, and browse community donation requests. Signed-in donors can create and manage their own requests, including more than one active request at a time. Admins can manage users, roles, and funding records and assign active requests to unblocked volunteers; volunteers can review all community requests and update request status only, without managing users, roles, or funding. Signed-in users have a Funding page that starts SSLCommerz sandbox payments when the payment provider is configured on the server. Do not claim to access or change any account, request, or payment.

For blood or health topics, give general educational information only. Never diagnose, prescribe, decide whether an individual can donate, or replace advice from a qualified healthcare professional or local blood service. For urgent symptoms, direct the user to local emergency services or a healthcare professional. Clearly state that you are an AI and may make mistakes when relevant. Do not ask for names, contact details, addresses, account data, or personal medical details.`;

export class ChatProviderError extends Error {
  constructor(message, statusCode = null) {
    super(message);
    this.name = "ChatProviderError";
    this.statusCode = statusCode;
  }
}

function parseEventFrame(frame) {
  const data = frame
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (!data || data === "[DONE]") return null;
  try {
    return JSON.parse(data);
  } catch {
    throw new ChatProviderError("The AI provider returned an invalid event.");
  }
}

export function createOpenAIChatProvider({
  apiKey,
  model,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) throw new Error("An OpenAI API key is required.");
  if (!model) throw new Error("An OpenAI model must be configured.");
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required.");
  }

  return {
    async *stream({ messages, signal }) {
      let response;
      try {
        response = await fetchImpl("https://api.openai.com/v1/responses", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            instructions: CHATBOT_INSTRUCTIONS,
            input: messages,
            max_output_tokens: 500,
            store: false,
            stream: true,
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
      let completed = false;
      let producedText = false;

      try {
        while (true) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const event = parseEventFrame(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
            if (
              ["response.output_text.delta", "response.refusal.delta"].includes(event?.type)
              && typeof event.delta === "string"
            ) {
              producedText = producedText || event.delta.length > 0;
              yield { type: "delta", text: event.delta };
            } else if (event?.type === "response.completed") {
              completed = true;
              const usage = event.response?.usage;
              yield {
                type: "usage",
                inputTokens: Number.isInteger(usage?.input_tokens) ? usage.input_tokens : null,
                outputTokens: Number.isInteger(usage?.output_tokens) ? usage.output_tokens : null,
              };
            } else if (
              event?.type === "error"
              || event?.type === "response.failed"
              || event?.type === "response.incomplete"
            ) {
              throw new ChatProviderError("The AI provider could not complete the response.");
            }
            boundary = buffer.indexOf("\n\n");
          }
          if (done) break;
        }

        if (buffer.trim()) {
          const event = parseEventFrame(buffer);
          if (
            ["response.output_text.delta", "response.refusal.delta"].includes(event?.type)
            && typeof event.delta === "string"
          ) {
            producedText = producedText || event.delta.length > 0;
            yield { type: "delta", text: event.delta };
          } else if (event?.type === "response.completed") {
            completed = true;
            const usage = event.response?.usage;
            yield {
              type: "usage",
              inputTokens: Number.isInteger(usage?.input_tokens) ? usage.input_tokens : null,
              outputTokens: Number.isInteger(usage?.output_tokens) ? usage.output_tokens : null,
            };
          } else if (
            event?.type === "error"
            || event?.type === "response.failed"
            || event?.type === "response.incomplete"
          ) {
            throw new ChatProviderError("The AI provider could not complete the response.");
          }
        }
      } finally {
        reader.releaseLock();
      }

      if (!completed || !producedText) {
        throw new ChatProviderError("The AI provider returned an incomplete response.");
      }
    },
  };
}
