import { MongoClient } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.MONGODB_URI);
export const database = mongoClient.db(env.DATABASE_NAME);

export function connectToDatabase() {
  return mongoClient.connect();
}
