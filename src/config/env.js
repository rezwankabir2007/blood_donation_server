import "dotenv/config";
import { z } from "zod";

const environmentSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017"),
  DATABASE_NAME: z.string().min(1).default("blood_donation"),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url(),
  CLIENT_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  OPENAI_CHATBOT_ENABLED: z.enum(["true", "false"]).default("false")
    .transform((value) => value === "true"),
  OPENAI_API_KEY: z.preprocess(
    (value) => (typeof value === "string" && !value.trim() ? undefined : value),
    z.string().min(1).optional(),
  ),
  OPENAI_MODEL: z.string().trim().min(1).default("gpt-6-luna"),
  GEMINI_CHATBOT_ENABLED: z.enum(["true", "false"]).default("true")
    .transform((value) => value === "true"),
  GEMINI_API_KEY: z.preprocess(
    (value) => (typeof value === "string" && !value.trim() ? undefined : value),
    z.string().min(1).optional(),
  ),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  IMGBB_API_KEY: z.string().optional(),
  SSLCOMMERZ_STORE_ID: z.string().optional(),
  SSLCOMMERZ_STORE_PASSWORD: z.string().optional(),
  SSLCOMMERZ_CALLBACK_BASE_URL: z.string().url().optional(),
});

const result = environmentSchema.safeParse(process.env);

if (!result.success) {
  const issues = result.error.issues
    .map(({ path, message }) => `${path.join(".")}: ${message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${issues}`);
}

export const env = result.data;
