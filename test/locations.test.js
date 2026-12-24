import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import test from "node:test";

import { buildLocationSeedOps } from "../src/services/locations.service.js";

const DATA_FILE_URL = new URL("../src/data/bangladesh-locations.json", import.meta.url);

async function readBundledData() {
  return JSON.parse(await readFile(DATA_FILE_URL, "utf8"));
}

test("bundled dataset covers all 64 districts with no empty entries", async () => {
  const data = await readBundledData();
  assert.equal(data.districtCount, 64);
  assert.equal(data.districts.length, 64);

  const names = data.districts.map((district) => district.name);
  assert.equal(new Set(names).size, 64, "district names must be unique");
  assert.deepEqual(
    names,
    [...names].sort((a, b) => a.localeCompare(b, "en")),
    "districts must be sorted alphabetically",
  );

  for (const district of data.districts) {
    assert.ok(district.name.trim().length > 0, "district name must not be empty");
    assert.ok(Array.isArray(district.upazilas), `${district.name} must have an upazila array`);
    assert.ok(district.upazilas.length > 0, `${district.name} must have at least one upazila`);
    for (const upazila of district.upazilas) {
      assert.equal(typeof upazila, "string", `${district.name} upazila must be a string`);
      assert.ok(upazila.trim().length > 0, `${district.name} upazila must not be empty`);
    }
    assert.equal(
      new Set(district.upazilas).size,
      district.upazilas.length,
      `${district.name} upazilas must be unique`,
    );
    assert.deepEqual(
      district.upazilas,
      [...district.upazilas].sort((a, b) => a.localeCompare(b, "en")),
      `${district.name} upazilas must be sorted`,
    );
  }

  assert.ok(data.upazilaCount >= 490, `expected a national-scale upazila count, got ${data.upazilaCount}`);
  const summed = data.districts.reduce((total, district) => total + district.upazilas.length, 0);
  assert.equal(summed, data.upazilaCount, "upazilaCount must match the summed arrays");
});

test("Dhaka and Gaibandha upazila lists match the official BBS list", async () => {
  const data = await readBundledData();
  const dhaka = data.districts.find((district) => district.name === "Dhaka");
  assert.ok(dhaka, "Dhaka district must exist");
  assert.deepEqual(dhaka.upazilas, ["Dhamrai", "Dohar", "Keraniganj", "Nawabganj", "Savar"]);

  const gaibandha = data.districts.find((district) => district.name === "Gaibandha");
  assert.ok(gaibandha, "Gaibandha district must exist");
  assert.deepEqual(gaibandha.upazilas, [
    "Fulchhari",
    "Gaibandha Sadar",
    "Gobindaganj",
    "Palashbari",
    "Sadullapur",
    "Saghata",
    "Sundarganj",
  ]);
});

test("seed operations are $setOnInsert-only and cover every district", async () => {
  const data = await readBundledData();
  const ops = buildLocationSeedOps(data.districts);
  assert.equal(ops.length, data.districts.length);

  const seen = new Set();
  for (const op of ops) {
    assert.deepEqual(Object.keys(op), ["filter", "update"]);
    assert.deepEqual(Object.keys(op.update), ["$setOnInsert"], "seed must never overwrite existing data");
    assert.equal(typeof op.filter.name, "string");
    assert.ok(!seen.has(op.filter.name), `duplicate seed op for ${op.filter.name}`);
    seen.add(op.filter.name);
    assert.deepEqual(op.update.$setOnInsert.name, op.filter.name);
    assert.ok(Array.isArray(op.update.$setOnInsert.upazilas));
  }
  assert.equal(seen.size, 64);
});

test("GET /api/locations returns the district dataset", async (t) => {
  process.env.BETTER_AUTH_SECRET ||= "test-only-better-auth-secret-32-characters";
  process.env.BETTER_AUTH_URL ||= "http://localhost:5000/api/auth";
  process.env.CLIENT_URL ||= "http://localhost:3000";
  process.env.JWT_SECRET ||= "test-only-jwt-secret-32-characters-long";

  const { createApp } = await import("../src/app.js");
  const { mongoClient } = await import("../src/config/database.js");
  // The endpoint reads MongoDB, which opens a pool; close it afterwards so
  // the test process can exit.
  t.after(() => mongoClient.close().catch(() => {}));
  const server = createServer(createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const response = await new Promise((resolve, reject) => {
    const req = request(
      new URL(`http://127.0.0.1:${address.port}/api/locations`),
      { method: "GET" },
      (res) => {
        let responseBody = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { responseBody += chunk; });
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(responseBody) });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.districts), "districts must be an array");
  assert.equal(response.body.districts.length, 64);
  assert.equal(response.body.count, 64);
  for (const district of response.body.districts) {
    assert.equal(typeof district.name, "string");
    assert.ok(Array.isArray(district.upazilas));
    assert.ok(district.upazilas.length > 0, `${district.name} must have upazilas`);
  }
});
