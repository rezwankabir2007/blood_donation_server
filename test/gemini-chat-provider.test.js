import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import test from "node:test";
import {
  ChatProviderError,
  createGeminiChatProvider,
} from "../src/services/gemini-chat-provider.js";
import { answerDonationFaq } from "../src/services/chatbot.service.js";

const testKey = "test-gemini-key-not-a-real-credential";

function geminiFrame(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function createGeminiSseResponse(frames) {
  const body = `${frames.map(geminiFrame).join("")}data: [DONE]\n\n`;
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function collect(provider, messages = [{ role: "user", content: "hello" }]) {
  return (async () => {
    const events = [];
    for await (const event of provider.stream({
      messages,
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    return events;
  })();
}

test("Gemini provider streams OpenAI-compatible events with the shared instructions", async () => {
  let requestUrl;
  let requestOptions;
  const provider = createGeminiChatProvider({
    apiKey: testKey,
    model: "gemini-3.5-flash-lite",
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return createGeminiSseResponse([
        { choices: [{ index: 0, delta: { content: "নমস্কার" } }] },
        { choices: [{ index: 0, delta: { content: " there." } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } },
      ]);
    },
  });

  const events = await collect(provider);

  assert.equal(
    requestUrl,
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  );
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers.Authorization, `Bearer ${testKey}`);
  const body = JSON.parse(requestOptions.body);
  assert.equal(body.model, "gemini-3.5-flash-lite");
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.messages[0].role, "system");
  assert.match(body.messages[0].content, /Lifeline Guide/);
  assert.deepEqual(body.messages.slice(1), [
    { role: "user", content: "hello" },
  ]);

  assert.deepEqual(events, [
    { type: "delta", text: "নমস্কার" },
    { type: "delta", text: " there." },
    { type: "usage", inputTokens: 12, outputTokens: 5 },
  ]);
});

test("Gemini provider finishes on [DONE] even when the connection stays open", { timeout: 3000 }, async () => {
  const chunk = new TextEncoder().encode(
    `${geminiFrame({ choices: [{ index: 0, delta: { content: "Done." } }] })}data: [DONE]\n\n`,
  );
  const provider = createGeminiChatProvider({
    apiKey: testKey,
    model: "gemini-3.5-flash-lite",
    fetchImpl: async () => new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(chunk);
          // Deliberately never closes: Gemini holds the socket after [DONE].
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    ),
  });

  const events = await collect(provider);
  assert.deepEqual(events, [{ type: "delta", text: "Done." }]);
});

test("Gemini provider does not turn provider failures into successful responses", async () => {
  const provider = createGeminiChatProvider({
    apiKey: testKey,
    model: "gemini-3.5-flash-lite",
    fetchImpl: async () => new Response("private upstream error", { status: 401 }),
  });

  await assert.rejects(async () => {
    await collect(provider);
  }, (error) => {
    assert.ok(error instanceof ChatProviderError);
    assert.equal(error.statusCode, 401);
    assert.doesNotMatch(error.message, /private upstream error/);
    return true;
  });
});

test("Gemini provider rejects a stream that never produces text", async () => {
  const provider = createGeminiChatProvider({
    apiKey: testKey,
    model: "gemini-3.5-flash-lite",
    fetchImpl: async () => createGeminiSseResponse([
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ]),
  });

  await assert.rejects(async () => {
    await collect(provider);
  }, (error) => {
    assert.ok(error instanceof ChatProviderError);
    assert.match(error.message, /incomplete response/i);
    return true;
  });
});

test("Gemini provider refuses to start without credentials", () => {
  assert.throws(() => createGeminiChatProvider({ apiKey: "", model: "m" }), /API key/);
  assert.throws(() => createGeminiChatProvider({ apiKey: testKey, model: "" }), /model/);
});

test("chatbot falls back to Gemini when OpenAI is not configured", async (t) => {
  process.env.BETTER_AUTH_SECRET ||= "test-only-better-auth-secret-32-characters";
  process.env.BETTER_AUTH_URL ||= "http://localhost:5000/api/auth";
  process.env.CLIENT_URL ||= "http://localhost:3000";
  process.env.JWT_SECRET ||= "test-only-jwt-secret-32-characters-long";
  process.env.OPENAI_CHATBOT_ENABLED = "false";
  process.env.OPENAI_API_KEY = "";
  process.env.GEMINI_CHATBOT_ENABLED = "true";
  process.env.GEMINI_API_KEY ||= testKey;
  process.env.GEMINI_MODEL ||= "gemini-3.5-flash-lite";

  const { createApp } = await import("../src/app.js");
  const server = createServer(createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/chatbot`;

  const status = await new Promise((resolve, reject) => {
    const req = request(new URL(`${baseUrl}/status`), { method: "GET" }, (res) => {
      let responseBody = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { responseBody += chunk; });
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(responseBody) });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(status.status, 200);
  assert.equal(status.body.providerConfigured, true);
  assert.equal(status.body.ageVerified, false);

  const gated = await new Promise((resolve, reject) => {
    const req = request(new URL(baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    }, (res) => {
      let responseBody = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { responseBody += chunk; });
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(responseBody) });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on("error", reject);
    req.end(JSON.stringify({ message: "hello" }));
  });
  assert.equal(gated.status, 200);
  assert.equal(gated.body.mode, "curated-faq");
  assert.equal(gated.body.ageVerificationRequired, true);
  assert.equal(gated.body.reply, answerDonationFaq("hello").reply);
});
