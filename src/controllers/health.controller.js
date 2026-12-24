import { getHealthStatus } from "../services/health.service.js";

export async function getHealth(req, res) {
  try {
    res.json(await getHealthStatus());
  } catch (error) {
    res.status(500).json({
      status: "down",
      service: "blood-donation-api",
      message: "Health check failed.",
    });
  }
}
