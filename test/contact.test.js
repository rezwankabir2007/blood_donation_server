import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import test from "node:test";

process.env.BETTER_AUTH_SECRET ||= "test-only-better-auth-secret-32-characters";
process.env.BETTER_AUTH_URL ||= "http://localhost:5000/api/auth";
process.env.CLIENT_URL ||= "http://localhost:3000";
process.env.JWT_SECRET ||= "test-only-jwt-secret-32-characters-long";

function requestJson(url, method, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = request(
      url,
      {
        method,
        headers: {
          ...headers,
          ...(body === undefined
            ? {}
            : {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
              }),
        },
      },
      (res) => {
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
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function postJson(url, body) {
  return requestJson(url, "POST", body);
}

test("POST /api/contact validates input and persists the homepage message", async (t) => {
  const { createApp } = await import("../src/app.js");
  const { getAuth } = await import("../src/config/auth.js");
  const { database, mongoClient } = await import("../src/config/database.js");

  const server = createServer(createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const endpoint = new URL(`http://127.0.0.1:${address.port}/api/contact`);
  const adminInbox = new URL(`http://127.0.0.1:${address.port}/api/contact-messages`);
  const auth = getAuth();
  const originalGetSession = auth.api.getSession;
  auth.api.getSession = async ({ headers }) => {
    const role = headers.get("x-test-role");
    if (!role) return null;
    return {
      user: { id: "test-user", role, isBlocked: false },
      session: {},
    };
  };
  t.after(() => {
    auth.api.getSession = originalGetSession;
  });

  const messages = database.collection("contactMessages");
  const visitorEmail = `qa-contact-${Date.now()}@example.com`;
  // Registered after the server hook and before the pool closes, so the
  // synthetic message is always removed while the client is still usable.
  t.after(async () => {
    await messages.deleteMany({ email: visitorEmail }).catch(() => {});
    await mongoClient.close().catch(() => {});
  });

  // Invalid payloads are rejected before anything is stored.
  const missingFields = await postJson(endpoint, { name: "Q" });
  assert.equal(missingFields.status, 400);
  const badEmail = await postJson(endpoint, {
    name: "QA Visitor",
    email: "not-an-email",
    message: "I would like to know how to volunteer with Lifeline.",
  });
  assert.equal(badEmail.status, 400);
  const unknownField = await postJson(endpoint, {
    name: "QA Visitor",
    email: visitorEmail,
    message: "I would like to know how to volunteer with Lifeline.",
    isAdmin: true,
  });
  assert.equal(unknownField.status, 400);
  assert.equal(await messages.countDocuments({ email: visitorEmail }), 0);

  assert.equal((await requestJson(adminInbox, "GET")).status, 401);
  assert.equal((await requestJson(new URL(`${adminInbox}/${"0".repeat(24)}`), "DELETE")).status, 401);
  assert.equal((await requestJson(adminInbox, "GET", undefined, { "x-test-role": "donor" })).status, 403);
  assert.equal((await requestJson(adminInbox, "GET", undefined, { "x-test-role": "volunteer" })).status, 403);

  const accepted = await postJson(endpoint, {
    name: "  QA Visitor ",
    email: `  ${visitorEmail.toUpperCase()} `,
    message: "I would like to know how to volunteer with Lifeline.",
  });
  assert.equal(accepted.status, 201);
  assert.equal(
    accepted.body.message,
    "Thanks for reaching out. Your message has been received and the team will review it.",
  );

  const saved = await messages.findOne({ email: visitorEmail });
  assert.ok(saved, "the message must be stored in MongoDB");
  assert.equal(saved.name, "QA Visitor");
  assert.equal(saved.message, "I would like to know how to volunteer with Lifeline.");
  assert.ok(saved.createdAt instanceof Date);

  const listed = await requestJson(adminInbox, "GET", undefined, { "x-test-role": "admin" });
  assert.equal(listed.status, 200);
  const savedMessage = listed.body.messages.find((message) => message.id === saved._id.toString());
  assert.deepEqual(savedMessage, {
    id: saved._id.toString(),
    name: "QA Visitor",
    email: visitorEmail,
    message: "I would like to know how to volunteer with Lifeline.",
    createdAt: saved.createdAt.toISOString(),
  });

  const deniedDelete = await requestJson(
    new URL(`${adminInbox}/${saved._id.toString()}`),
    "DELETE",
    undefined,
    { "x-test-role": "volunteer" },
  );
  assert.equal(deniedDelete.status, 403);
  const deleted = await requestJson(
    new URL(`${adminInbox}/${saved._id.toString()}`),
    "DELETE",
    undefined,
    { "x-test-role": "admin" },
  );
  assert.equal(deleted.status, 200);
  assert.equal(await messages.findOne({ _id: saved._id }), null);
});
