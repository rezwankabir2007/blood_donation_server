import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { getAuthHandler } from "./config/auth.js";
import helmet from "helmet";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import apiRouter from "./routes/api.routes.js";

export function createApp() {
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
  app.use(
    "/api",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 100,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  app.use(
    "/api/users/me/image",
    express.raw({
      type: ["image/jpeg", "image/png", "image/gif", "image/webp"],
      limit: "2mb",
    }),
  );
  app.all("/api/auth/*path", (req, res, next) =>
    getAuthHandler()(req, res, next),
  );
  app.use("/api", apiRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
