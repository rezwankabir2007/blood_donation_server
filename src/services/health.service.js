export function getHealthStatus() {
  return {
    status: "ok",
    service: "blood-donation-api",
    timestamp: new Date().toISOString(),
  };
}
