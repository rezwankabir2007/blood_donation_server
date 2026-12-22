import assert from "node:assert/strict";
import test from "node:test";
import {
  assertSafeTestSeedEnvironment,
  getSeedPassword,
  getSeedRoleCounts,
  TEST_USER_DATABASE,
  TEST_USER_NAMESPACE,
  TEST_USERS,
} from "../src/services/test-user-seed.js";
import { BLOOD_GROUPS } from "../src/utils/api-helpers.js";

test("test seed has the requested fictional identities and supported values", () => {
  assert.equal(TEST_USERS.length, 15);
  assert.deepEqual(getSeedRoleCounts(), { admin: 1, volunteer: 2, donor: 12 });
  assert.equal(new Set(TEST_USERS.map(({ email }) => email)).size, 15);

  for (const user of TEST_USERS) {
    assert.match(user.email, /^[a-z0-9-]+@example\.com$/);
    assert.match(user.name, /^Fictional Seed /);
    assert.ok(BLOOD_GROUPS.includes(user.bloodGroup));
    assert.equal(user.district, "Dhaka");
    assert.equal(user.upazila, "Savar");
  }

  assert.equal(TEST_USER_NAMESPACE, "lifeline-test-seed-v1");
});

test("test seed requires its exact isolated database and explicit flag", () => {
  const safeConfig = {
    nodeEnv: "development",
    databaseName: TEST_USER_DATABASE,
    testDatabase: "true",
  };
  assert.doesNotThrow(() => assertSafeTestSeedEnvironment(safeConfig));
  assert.throws(() => assertSafeTestSeedEnvironment({
    ...safeConfig,
    nodeEnv: " Production ",
  }), /disabled in production/);
  assert.throws(() => assertSafeTestSeedEnvironment({
    ...safeConfig,
    databaseName: "blood_donation",
  }), /explicitly isolated test database/);
  assert.throws(() => assertSafeTestSeedEnvironment({
    ...safeConfig,
    testDatabase: "false",
  }), /explicitly isolated test database/);
});

test("test seed password must be supplied locally and meet minimum length", () => {
  assert.throws(() => getSeedPassword(undefined), /SEED_TEST_PASSWORD/);
  assert.throws(() => getSeedPassword("short"), /at least 12 characters/);
  assert.equal(getSeedPassword("locally-supplied-password"), "locally-supplied-password");
});
