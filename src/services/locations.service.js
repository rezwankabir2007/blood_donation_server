import { readFile } from "node:fs/promises";
import { database } from "../config/database.js";

const DATA_FILE_URL = new URL("../data/bangladesh-locations.json", import.meta.url);
const COLLECTION_NAME = "locations";

let bundledPromise = null;

// The bundled snapshot is the fallback when the locations collection has not
// been seeded yet, so the app still offers suggestions on a fresh database.
function loadBundledLocations() {
  if (!bundledPromise) {
    bundledPromise = readFile(DATA_FILE_URL, "utf8")
      .then((text) => {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed?.districts) ? parsed.districts : [];
      })
      .catch((error) => {
        bundledPromise = null;
        console.error("Failed to load bundled Bangladesh locations:", error?.message || error);
        return [];
      });
  }
  return bundledPromise;
}

// $setOnInsert-only operations make the seed script safe to run repeatedly
// without overwriting or duplicating existing reference documents.
export function buildLocationSeedOps(bundledDistricts) {
  return bundledDistricts.map((district) => ({
    filter: { name: district.name },
    update: {
      $setOnInsert: {
        name: district.name,
        upazilas: district.upazilas,
      },
    },
  }));
}

// Returns the districts from MongoDB when the collection is seeded, otherwise
// falls back to the bundled snapshot shipped with the server.
export async function getBangladeshLocations() {
  try {
    const fromDatabase = await database
      .collection(COLLECTION_NAME)
      .find({}, { projection: { _id: 0, name: 1, upazilas: 1 } })
      .sort({ name: 1 })
      .toArray();
    if (fromDatabase.length > 0) return fromDatabase;
  } catch (error) {
    console.error("Locations collection read failed, using bundled data:", error?.message || error);
  }
  return loadBundledLocations();
}

export { loadBundledLocations };
