import { BLOOD_GROUPS } from "../utils/api-helpers.js";

export const TEST_USER_NAMESPACE = "lifeline-test-seed-v1";
export const TEST_USER_DATABASE = "blood_donation_test_seed";

const userDefinitions = [
  {
    name: "Fictional Seed Admin",
    email: "seed-admin@example.com",
    role: "admin",
    bloodGroup: "O+",
  },
  {
    name: "Fictional Seed Volunteer 01",
    email: "seed-volunteer-01@example.com",
    role: "volunteer",
    bloodGroup: "A+",
  },
  {
    name: "Fictional Seed Volunteer 02",
    email: "seed-volunteer-02@example.com",
    role: "volunteer",
    bloodGroup: "B+",
  },
  ...BLOOD_GROUPS.concat(BLOOD_GROUPS.slice(0, 4)).map((bloodGroup, index) => ({
    name: `Fictional Seed Donor ${String(index + 1).padStart(2, "0")}`,
    email: `seed-donor-${String(index + 1).padStart(2, "0")}@example.com`,
    role: "donor",
    bloodGroup,
  })),
];

export const TEST_USERS = Object.freeze(userDefinitions.map((user) => Object.freeze({
  ...user,
  district: "Dhaka",
  upazila: "Savar",
})));

export function assertSafeTestSeedEnvironment({
  nodeEnv,
  databaseName,
  testDatabase,
}) {
  if (nodeEnv?.trim().toLowerCase() === "production") {
    throw new Error("Test-user seeding and cleanup are disabled in production.");
  }
  if (databaseName !== TEST_USER_DATABASE || testDatabase !== "true") {
    throw new Error(
      `Set DATABASE_NAME=${TEST_USER_DATABASE} and TEST_DATABASE=true for an explicitly isolated test database.`,
    );
  }
}

export function getSeedPassword(value) {
  if (typeof value !== "string" || value.length < 12) {
    throw new Error("Set SEED_TEST_PASSWORD locally to a password at least 12 characters long.");
  }
  return value;
}

export function getSeedRoleCounts(users = TEST_USERS) {
  return users.reduce((counts, user) => {
    counts[user.role] = (counts[user.role] || 0) + 1;
    return counts;
  }, {});
}
