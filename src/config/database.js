import { MongoClient } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.MONGODB_URI);
export const database = mongoClient.db(env.DATABASE_NAME);

let connectionPromise;
let indexesPromise;
let initializationPromise;

export function connectToDatabase() {
  if (!connectionPromise) {
    connectionPromise = mongoClient.connect().catch((error) => {
      connectionPromise = undefined;
      throw error;
    });
  }
  return connectionPromise;
}

export function ensureDatabaseIndexes() {
  if (!indexesPromise) {
    indexesPromise = (async () => {
      // The old one-active-request-per-donor rule is intentionally gone:
      // donors may now create several different requests. Dropping an index
      // never deletes documents, so existing records are untouched. The
      // index is tolerated as already-absent on fresh databases.
      try {
        await database.collection("donationRequests").dropIndex(
          "unique_active_donation_request_per_donor",
        );
      } catch (error) {
        if (error?.code !== 27 && error?.codeName !== "IndexNotFound") throw error;
      }
      // Idempotency key: at most one request per (donor, form submission),
      // so a retried submit replays instead of duplicating. Partial filter
      // keeps legacy documents without the field out of the index.
      await database.collection("donationRequests").createIndex(
        { userId: 1, clientRequestId: 1 },
        {
          name: "unique_donor_request_idempotency",
          unique: true,
          partialFilterExpression: { clientRequestId: { $type: "string" } },
        },
      );
      await database.collection("donationRequests").createIndex(
        { assignedVolunteerId: 1, status: 1, createdAt: -1 },
        { name: "volunteer_request_coordination" },
      );
      await database.collection("user").createIndex(
        { role: 1, isBlocked: 1, isDonorPublic: 1 },
        { name: "public_donor_visibility" },
      );
      await database.collection("transactions").createIndex(
        { tranId: 1 },
        { name: "unique_payment_transaction_id", unique: true },
      );
      await database.collection("transactions").createIndex(
        { validationId: 1 },
        {
          name: "unique_payment_validation_id",
          unique: true,
          partialFilterExpression: { validationId: { $type: "string" } },
        },
      );
      await database.collection("transactions").createIndex(
        { userId: 1, createdAt: -1 },
        { name: "user_payment_history" },
      );
      await database.collection("locations").createIndex(
        { name: 1 },
        { name: "unique_location_district_name", unique: true },
      );
      await database.collection("contactMessages").createIndex(
        { createdAt: -1 },
        { name: "contact_message_submission_date" },
      );
    })().catch((error) => {
      indexesPromise = undefined;
      throw error;
    });
  }
  return indexesPromise;
}

export function initializeDatabase() {
  if (!initializationPromise) {
    initializationPromise = connectToDatabase()
      .then(() => ensureDatabaseIndexes())
      .catch((error) => {
        initializationPromise = undefined;
        throw error;
      });
  }
  return initializationPromise;
}
