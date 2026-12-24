import { database } from "../config/database.js";

// Reports ok only when MongoDB actually answers a ping, so a deployment
// health check can distinguish "process up" from "database reachable".
export async function getHealthStatus() {
  let databaseStatus = "down";
  try {
    await database.command({ ping: 1 });
    databaseStatus = "up";
  } catch (error) {
    console.error("Health check MongoDB ping failed:", error?.message || error);
  }
  return {
    status: databaseStatus === "up" ? "ok" : "degraded",
    service: "blood-donation-api",
    database: databaseStatus,
    timestamp: new Date().toISOString(),
  };
}
