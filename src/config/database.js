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
}
