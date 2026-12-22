import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { answerDonationFaq } from "../src/services/chatbot.service.js";

function postJson(url, body) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
      (res) => {
        let responseBody = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          responseBody += chunk;
        });
        res.on("end", () => {
          try {
            resolve({
              status: res.statusCode,
              body: JSON.parse(responseBody),
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

test("curated FAQ handles greetings, donation information, and individual health questions safely", () => {
  const greeting = answerDonationFaq("hello");
  assert.equal(greeting.mode, "curated-faq");
  assert.match(greeting.reply, /curated FAQ/i);
  assert.equal(greeting.sources.length, 0);

  const aftercare = answerDonationFaq("What should I do after donating?");
  assert.match(aftercare.reply, /aftercare instructions/i);
  assert.equal(aftercare.sources[0].label.includes("NHS Blood and Transplant"), true);

  const eligibility = answerDonationFaq("Can I donate with my condition?");
  assert.match(eligibility.reply, /cannot decide whether you can donate/i);

  const unknown = answerDonationFaq("How do I contact an office in my area?");
  assert.match(unknown.reply, /don't have a verified FAQ answer/i);
});

test("chatbot API validates input and answers locally without calling an AI provider", async (t) => {
  process.env.BETTER_AUTH_SECRET ||= "test-only-better-auth-secret-32-characters";
  process.env.BETTER_AUTH_URL ||= "http://localhost:5000/api/auth";
  process.env.CLIENT_URL ||= "http://localhost:3000";
  process.env.JWT_SECRET ||= "test-only-jwt-secret-32-characters-long";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Unexpected outbound provider request.");
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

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

  const response = await postJson(baseUrl, { message: "hello" });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    reply: answerDonationFaq("hello").reply,
    mode: "curated-faq",
    sources: [],
  });

  const emptyResponse = await postJson(baseUrl, { message: "  " });
  assert.equal(emptyResponse.status, 400);

  const oversizedResponse = await postJson(baseUrl, { message: "x".repeat(1001) });
  assert.equal(oversizedResponse.status, 400);
});
