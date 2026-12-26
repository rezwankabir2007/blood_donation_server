import { APIError, betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { toNodeHandler } from "better-auth/node";
import { ObjectId } from "mongodb";
import { database } from "./database.js";
import { env } from "./env.js";

let authHandler;
let authInstance;

export function getAuth() {
  if (!authInstance) {
    getAuthHandler();
  }
  return authInstance;
}

export function getAuthHandler() {
  if (!authHandler) {
    const secureAuthURL = env.BETTER_AUTH_URL.startsWith("https://");
    const auth = betterAuth({
      database: mongodbAdapter(database),
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      trustedOrigins: [env.CLIENT_URL],
      advanced: {
        defaultCookieAttributes: {
          sameSite: secureAuthURL ? "none" : "lax",
          secure: secureAuthURL,
        },
      },
      user: {
        additionalFields: {
          role: {
            type: "string",
            required: false,
            defaultValue: "donor",
            input: false,
          },
          bloodGroup: { type: "string", required: false, input: true },
          district: { type: "string", required: false, input: true },
          upazila: { type: "string", required: false, input: true },
          phone: { type: "string", required: false, input: false },
          address: { type: "string", required: false, input: false },
          isBlocked: {
            type: "boolean",
            required: false,
            defaultValue: false,
            input: false,
          },
          isDonorPublic: {
            type: "boolean",
            required: false,
            defaultValue: false,
            input: false,
          },
        },
      },
      emailAndPassword: {
        enabled: true,
      },
      // Blocked accounts must not be able to start a new session (sign-in).
      // Existing sessions are revoked when an admin blocks the account.
      databaseHooks: {
        session: {
          create: {
            async before(session) {
              try {
                const rawUserId = session?.userId;
                if (!rawUserId) return;
                const userId =
                  typeof rawUserId === "string" && /^[a-f\d]{24}$/i.test(rawUserId)
                    ? new ObjectId(rawUserId)
                    : rawUserId;
                const user = await database
                  .collection("user")
                  .findOne({ _id: userId }, { projection: { isBlocked: 1 } });
                if (user?.isBlocked) {
                  throw new APIError("FORBIDDEN", {
                    message: "This account has been blocked. Contact an administrator.",
                    code: "ACCOUNT_BLOCKED",
                  });
                }
              } catch (error) {
                if (error instanceof APIError) throw error;
                // If the lookup itself fails, let the session through;
                // requireUnblocked still rejects blocked accounts on every
                // protected feature route.
              }
            },
          },
        },
      },
    });

    authInstance = auth;
    authHandler = toNodeHandler(auth);
  }

  return authHandler;
}
