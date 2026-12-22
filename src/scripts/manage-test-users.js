import { ObjectId } from "mongodb";
import { database, mongoClient } from "../config/database.js";
import { env } from "../config/env.js";
import { getAuth } from "../config/auth.js";
import {
  assertSafeTestSeedEnvironment,
  getSeedPassword,
  TEST_USER_NAMESPACE,
  TEST_USERS,
} from "../services/test-user-seed.js";

const action = process.argv[2];
const confirmed = process.argv.includes("--confirm");
const userCollection = database.collection("user");
const accountCollection = database.collection("account");
const sessionCollection = database.collection("session");
const requestCollection = database.collection("donationRequests");
const seedEmails = TEST_USERS.map(({ email }) => email);

function assertSafeEnvironment() {
  assertSafeTestSeedEnvironment({
    nodeEnv: process.env.NODE_ENV,
    databaseName: env.DATABASE_NAME,
    testDatabase: process.env.TEST_DATABASE,
  });
}

function exactEmailFilter() {
  return { email: { $in: seedEmails } };
}

function assertSeedOwned(users) {
  const unmarked = users.filter((user) => user.testSeedNamespace !== TEST_USER_NAMESPACE);
  if (unmarked.length) {
    throw new Error(
      "A reserved test email already exists without the seed marker; no user records were changed.",
    );
  }
}

async function findSeedUsers() {
  return userCollection.find(exactEmailFilter(), {
    collation: { locale: "en", strength: 2 },
  }).toArray();
}

async function validateExistingCredentials(users, password) {
  const auth = getAuth();
  for (const user of users) {
    try {
      await auth.api.signInEmail({
        body: { email: user.email, password, rememberMe: false },
      });
    } catch {
      throw new Error(
        "An existing seeded account did not authenticate with SEED_TEST_PASSWORD; no existing password was changed.",
      );
    }
  }
}

async function seedUsers() {
  const password = getSeedPassword(process.env.SEED_TEST_PASSWORD);
  const existingUsers = await findSeedUsers();
  assertSeedOwned(existingUsers);
  await validateExistingCredentials(existingUsers, password);

  const existingByEmail = new Map(
    existingUsers.map((user) => [user.email.toLowerCase(), user]),
  );
  const auth = getAuth();

  for (const seedUser of TEST_USERS) {
    let user = existingByEmail.get(seedUser.email);
    if (!user) {
      const result = await auth.api.signUpEmail({
        body: {
          name: seedUser.name,
          email: seedUser.email,
          password,
          bloodGroup: seedUser.bloodGroup,
          district: seedUser.district,
          upazila: seedUser.upazila,
        },
      });
      if (!result?.user?.id || !ObjectId.isValid(result.user.id)) {
        throw new Error("Better Auth did not return a valid new user identity.");
      }
      user = await userCollection.findOne({ _id: new ObjectId(result.user.id) });
      if (!user || user.email !== seedUser.email) {
        throw new Error("The new Better Auth user could not be verified in MongoDB.");
      }
    }

    const result = await userCollection.updateOne(
      {
        _id: user._id,
        email: seedUser.email,
        ...(existingByEmail.has(seedUser.email)
          ? { testSeedNamespace: TEST_USER_NAMESPACE }
          : {}),
      },
      {
        $set: {
          role: seedUser.role,
          bloodGroup: seedUser.bloodGroup,
          district: seedUser.district,
          upazila: seedUser.upazila,
          isDonorPublic: false,
          testSeedNamespace: TEST_USER_NAMESPACE,
        },
      },
    );
    if (result.matchedCount !== 1) {
      throw new Error("A seeded user changed during setup; stopping without modifying other users.");
    }
  }

  await verifyUsers(password);
  console.log(`Seeded and authenticated ${TEST_USERS.length} isolated test accounts.`);
}

async function verifyUsers(password) {
  const users = await userCollection.find({
    ...exactEmailFilter(),
    testSeedNamespace: TEST_USER_NAMESPACE,
  }, {
    collation: { locale: "en", strength: 2 },
  }).toArray();

  if (users.length !== TEST_USERS.length) {
    throw new Error(`Expected ${TEST_USERS.length} marked users; found ${users.length}.`);
  }

  const usersByEmail = new Map(users.map((user) => [user.email.toLowerCase(), user]));
  const auth = getAuth();

  for (const seedUser of TEST_USERS) {
    const user = usersByEmail.get(seedUser.email);
    if (
      !user
      || user.role !== seedUser.role
      || user.bloodGroup !== seedUser.bloodGroup
      || user.district !== seedUser.district
      || user.upazila !== seedUser.upazila
      || user.isDonorPublic !== false
    ) {
      throw new Error(`Seed account validation failed for ${seedUser.email}.`);
    }

    const credential = await accountCollection.findOne({
      userId: user._id,
      providerId: "credential",
    });
    if (!credential) {
      throw new Error(`Better Auth credential account is missing for ${seedUser.email}.`);
    }

    try {
      await auth.api.signInEmail({
        body: { email: seedUser.email, password, rememberMe: false },
      });
    } catch {
      throw new Error(`Better Auth authentication failed for ${seedUser.email}.`);
    }
  }
}

async function verifyCommand() {
  await verifyUsers(getSeedPassword(process.env.SEED_TEST_PASSWORD));
  console.log(`Verified authentication, roles, profile values, and private donor visibility for ${TEST_USERS.length} accounts.`);
}

async function cleanupUsers() {
  const users = await findSeedUsers();
  assertSeedOwned(users);

  if (users.length === 0) {
    console.log("No marked test accounts found; nothing to clean up.");
    return;
  }

  const ids = users.map(({ _id }) => _id);
  const idValues = ids.flatMap((id) => [id, id.toString()]);
  const linkedRequests = await requestCollection.countDocuments({
    $or: [
      { userId: { $in: idValues } },
      { assignedVolunteerId: { $in: idValues } },
    ],
  });
  if (linkedRequests > 0) {
    throw new Error(
      "Cleanup refused because test accounts have linked donation requests; resolve those records separately first.",
    );
  }

  console.log(`Found ${users.length} marked test accounts and their Better Auth records.`);
  if (!confirmed) {
    console.log("Dry run only. Re-run with --confirm to remove only these marked accounts.");
    return;
  }

  const accountResult = await accountCollection.deleteMany({ userId: { $in: idValues } });
  const sessionResult = await sessionCollection.deleteMany({ userId: { $in: idValues } });
  const userResult = await userCollection.deleteMany({
    _id: { $in: ids },
    email: { $in: seedEmails },
    testSeedNamespace: TEST_USER_NAMESPACE,
  }, {
    collation: { locale: "en", strength: 2 },
  });
  if (userResult.deletedCount !== users.length) {
    throw new Error("Cleanup did not remove the expected marked user records; re-run after reviewing the isolated test database.");
  }

  console.log(
    `Removed ${userResult.deletedCount} seeded users, ${accountResult.deletedCount} credential accounts, and ${sessionResult.deletedCount} sessions.`,
  );
}

async function main() {
  assertSafeEnvironment();
  if (!["seed", "verify", "cleanup"].includes(action)) {
    throw new Error("Choose one command: seed, verify, or cleanup.");
  }
  if (action === "seed") {
    if (!confirmed) {
      throw new Error("Pass --confirm to create the isolated test accounts.");
    }
    await seedUsers();
  } else if (action === "verify") {
    await verifyCommand();
  } else {
    await cleanupUsers();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Test-user management command failed.");
  process.exitCode = 1;
} finally {
  await mongoClient.close();
}
