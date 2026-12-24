import { MongoClient } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.MONGODB_URI);
export const database = mongoClient.db(env.DATABASE_NAME);

export function connectToDatabase() {
  return mongoClient.connect();
}

export async function ensureDatabaseIndexes() {
  await database.collection("donationRequests").createIndex(
    { userId: 1 },
    {
      name: "unique_active_donation_request_per_donor",
      unique: true,
      partialFilterExpression: {
        status: { $in: ["pending", "in-progress"] },
      },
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
}
