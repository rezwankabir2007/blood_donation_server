import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { getAuthHandler } from "./config/auth.js";
import helmet from "helmet";
import { env } from "./config/env.js";
import { initializeDatabase } from "./config/database.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { validateSignupPasswordMiddleware } from "./middleware/validate-signup.js";
import apiRouter from "./routes/api.routes.js";

export function createApp({ initializeDatabaseOnRequest = false } = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  // Session checks and page reads run on every navigation, so the shared
  // budget has to absorb ordinary browsing while still bounding abuse.
  app.use(
    "/api",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 500,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      skip: (req) => req.method === "OPTIONS",
      message: {
        error: "Too Many Requests",
        message: "Too many requests. Wait a moment and try again.",
      },
    }),
  );
  // Credential endpoints keep a much tighter per-IP budget.
  app.use(
    ["/api/auth/sign-in/email", "/api/auth/sign-up/email"],
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 20,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      skip: (req) => req.method === "OPTIONS",
      message: {
        error: "Too Many Requests",
        message: "Too many sign-in attempts. Wait a moment and try again.",
      },
    }),
  );
  app.use(
    "/api/users/me/image",
    express.raw({
      type: ["image/jpeg", "image/png", "image/gif", "image/webp"],
      limit: "2mb",
    }),
  );
  if (initializeDatabaseOnRequest) {
    app.use("/api", async (_req, _res, next) => {
      await initializeDatabase();
      next();
    });
  }
  app.all("/api/auth/sign-up/email", validateSignupPasswordMiddleware);
  app.all("/api/auth/*path", (req, res, next) =>
    getAuthHandler()(req, res, next),
  );
  app.use("/api", apiRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp({ initializeDatabaseOnRequest: true });

export default app;
