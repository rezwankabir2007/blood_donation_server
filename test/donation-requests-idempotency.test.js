import assert from "node:assert/strict";
import test, { after } from "node:test";

// The database module reads these at import time; provide test-only
// values when the local .env is absent.
process.env.BETTER_AUTH_SECRET ||= "test-only-better-auth-secret-32-characters";
process.env.BETTER_AUTH_URL ||= "http://localhost:5000/api/auth";
process.env.CLIENT_URL ||= "http://localhost:3000";
process.env.JWT_SECRET ||= "test-only-jwt-secret-32-characters-long";

async function dbModule() {
  return import("../src/config/database.js");
}

// Shared MongoClient pool: close it once after every test in this file
// so the test process can exit.
after(async () => {
  const { mongoClient } = await dbModule();
  await mongoClient.close().catch(() => {});
});

test("the restrictive one-active-request index is replaced by the idempotency index", async () => {
  const { ensureDatabaseIndexes, database } = await dbModule();
  await ensureDatabaseIndexes();

  const indexNames = (await database
    .collection("donationRequests")
    .listIndexes()
    .toArray()).map((index) => index.name);

  assert.equal(
    indexNames.includes("unique_active_donation_request_per_donor"),
    false,
    "the old donor-level unique index must be dropped (dropping an index never deletes documents)",
  );
  assert.equal(
    indexNames.includes("unique_donor_request_idempotency"),
    true,
    "the (userId, clientRequestId) idempotency index must exist",
  );

  const idempotencyIndex = (await database
    .collection("donationRequests")
    .listIndexes()
    .toArray())
    .find((index) => index.name === "unique_donor_request_idempotency");
  assert.equal(idempotencyIndex.unique, true);
  assert.deepEqual(idempotencyIndex.key, { userId: 1, clientRequestId: 1 });
  assert.deepEqual(
    idempotencyIndex.partialFilterExpression,
    { clientRequestId: { $type: "string" } },
    "legacy documents without the key must stay out of the unique index",
  );
});

test("one donor can store multiple active requests; a repeated idempotency key is rejected", async (t) => {
  const { ensureDatabaseIndexes, database } = await dbModule();
  await ensureDatabaseIndexes();
  const collection = database.collection("donationRequests");
  const userId = `test-idempotency-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  // Always remove the synthetic documents, even when an assertion fails.
  t.after(() => collection.deleteMany({ userId }).catch(() => {}));

  const baseDocument = {
    status: "pending",
    userId,
    recipientName: "Index Test Recipient",
    bloodGroup: "O+",
    hospital: "Index Test Hospital",
    district: "Dhaka",
    upazila: "Dhanmondi",
    donationDate: "2028-01-01",
    details: "",
    description: "",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Two different active requests for the same donor must both be stored.
  await collection.insertOne({
    ...baseDocument,
    clientRequestId: "index-test-key-alpha-0001",
  });
  await collection.insertOne({
    ...baseDocument,
    clientRequestId: "index-test-key-beta-0002",
  });
  assert.equal(await collection.countDocuments({ userId }), 2);

  // Replaying the same submission key must fail with a duplicate-key
  // error (11000) so the route can return the already-saved request.
  await assert.rejects(
    () => collection.insertOne({
      ...baseDocument,
      clientRequestId: "index-test-key-alpha-0001",
    }),
    (error) => error?.code === 11000,
  );
  assert.equal(
    await collection.countDocuments({ userId }),
    2,
    "a duplicate submission must never create a third document",
  );
});
