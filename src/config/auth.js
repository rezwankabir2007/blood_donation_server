import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { toNodeHandler } from "better-auth/node";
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
    const auth = betterAuth({
      database: mongodbAdapter(database),
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      trustedOrigins: [env.CLIENT_URL],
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
    });

    authInstance = auth;
    authHandler = toNodeHandler(auth);
  }

  return authHandler;
}
