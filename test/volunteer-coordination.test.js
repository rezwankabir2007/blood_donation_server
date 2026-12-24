import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { ObjectId } from "mongodb";
import test from "node:test";

process.env.BETTER_AUTH_SECRET ||= "test-only-better-auth-secret-32-characters";
process.env.BETTER_AUTH_URL ||= "http://localhost:5000/api/auth";
process.env.CLIENT_URL ||= "http://localhost:3000";
process.env.JWT_SECRET ||= "test-only-jwt-secret-32-characters-long";

function requestJson(url, method, body, role) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      url,
      {
        method,
        headers: {
          ...(role ? { "x-test-role": role } : {}),
          ...(payload === undefined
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

test("volunteers can review all requests and make only allowed coordination changes", async (t) => {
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
  const apiBase = `http://127.0.0.1:${address.port}/api`;
  const requests = database.collection("donationRequests");
  const fixtureId = new ObjectId();
  const fixtureUserId = `qa-volunteer-coordination-${Date.now()}`;
  const fixture = {
    _id: fixtureId,
    userId: `${fixtureUserId}-owner`,
    assignedVolunteerId: `${fixtureUserId}-someone-else`,
    recipientName: `${fixtureUserId} recipient`,
    bloodGroup: "O+",
    hospital: `${fixtureUserId} hospital`,
    district: "Dhaka",
    upazila: "Savar",
    donationDate: "2028-01-01",
    details: "",
    description: "",
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  await requests.insertOne(fixture);
  t.after(async () => {
    await requests.deleteMany({ userId: fixture.userId }).catch(() => {});
    await mongoClient.close().catch(() => {});
  });

  const auth = getAuth();
  const originalGetSession = auth.api.getSession;
  auth.api.getSession = async ({ headers }) => {
    const role = headers.get("x-test-role");
    if (!role) return null;
    return {
      user: { id: `${fixtureUserId}-${role}`, role, isBlocked: false },
      session: {},
    };
  };

  t.after(async () => {
    auth.api.getSession = originalGetSession;
  });

  const coordinationUrl = new URL(`${apiBase}/donation-requests/coordination`);
  coordinationUrl.searchParams.set("search", fixtureUserId);
  coordinationUrl.searchParams.set("status", "pending");
  const unauthenticated = await requestJson(coordinationUrl, "GET");
  assert.equal(unauthenticated.status, 401);

  const visible = await requestJson(coordinationUrl, "GET", undefined, "volunteer");
  assert.equal(visible.status, 200);
  assert.equal(visible.body.pagination.total, 1);
  assert.equal(visible.body.requests[0].id, fixtureId.toString());

  const forbiddenStatus = await requestJson(
    `${apiBase}/donation-requests/${fixtureId}`,
    "PATCH",
    { status: "done" },
    "volunteer",
  );
  assert.equal(forbiddenStatus.status, 409);

  const forbiddenDetailEdit = await requestJson(
    `${apiBase}/donation-requests/${fixtureId}`,
    "PATCH",
    { recipientName: "Not permitted" },
    "volunteer",
  );
  assert.equal(forbiddenDetailEdit.status, 403);

  const updated = await requestJson(
    `${apiBase}/donation-requests/${fixtureId}`,
    "PATCH",
    { status: "in-progress" },
    "volunteer",
  );
  assert.equal(updated.status, 200);
  assert.equal(updated.body.request.status, "in-progress");

  const terminalTransition = await requestJson(
    `${apiBase}/donation-requests/${fixtureId}`,
    "PATCH",
    { status: "pending" },
    "volunteer",
  );
  assert.equal(terminalTransition.status, 409);

  const adminOnlyEndpoints = [
    ["GET", `${apiBase}/users`],
    ["PATCH", `${apiBase}/users/${new ObjectId()}`, { role: "admin" }],
    ["GET", `${apiBase}/dashboard/stats`],
    ["PATCH", `${apiBase}/donation-requests/${fixtureId}/assignment`, { volunteerId: null }],
  ];
  for (const [method, url, body] of adminOnlyEndpoints) {
    const response = await requestJson(url, method, body, "volunteer");
    assert.equal(response.status, 403, `${method} ${url} must stay admin-only`);
  }
});
