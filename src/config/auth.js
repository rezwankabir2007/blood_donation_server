import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { toNodeHandler } from "better-auth/node";
import { database } from "./database.js";
import { env } from "./env.js";

let authHandler;

export function getAuthHandler() {
  if (!authHandler) {
    const auth = betterAuth({
      database: mongodbAdapter(database),
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      trustedOrigins: [env.CLIENT_URL],
      emailAndPassword: {
        enabled: true,
      },
    });

    authHandler = toNodeHandler(auth);
  }

  return authHandler;
}
