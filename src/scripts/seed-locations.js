// Seeds the locations collection with the bundled Bangladesh district and
// upazila reference data. Uses $setOnInsert only, so it is safe to run any
// number of times: existing documents are never overwritten or duplicated.
import { database, mongoClient } from "../config/database.js";
import {
  buildLocationSeedOps,
  loadBundledLocations,
} from "../services/locations.service.js";

async function seedLocations() {
  const bundled = await loadBundledLocations();
  if (!bundled.length) {
    throw new Error("Bundled Bangladesh location data is missing or empty.");
  }

  const locations = database.collection("locations");
  const ops = buildLocationSeedOps(bundled);

  let inserted = 0;
  let skipped = 0;
  for (const { filter, update } of ops) {
    const existing = await locations.findOne(filter, { projection: { _id: 1 } });
    if (existing) {
      skipped += 1;
      continue;
    }
    try {
      await locations.updateOne(filter, update, { upsert: true });
      inserted += 1;
    } catch (error) {
      // A concurrent run can win the unique-index race; that district is
      // already present, so treat it as a skip rather than a failure.
      if (error?.code === 11000) skipped += 1;
      else throw error;
    }
  }

  const total = await locations.countDocuments();
  console.log(`locations seeded: ${inserted} inserted, ${skipped} already present, ${total} total districts.`);
}

try {
  await seedLocations();
} catch (error) {
  console.error("Location seeding failed:", error?.message || error);
  process.exitCode = 1;
} finally {
  await mongoClient.close();
}
