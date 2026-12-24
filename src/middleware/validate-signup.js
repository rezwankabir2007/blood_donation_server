import { validateSignupPassword } from "../validators/password-validator.js";

/**
 * Validates the password on `POST /api/auth/sign-up/email` before BetterAuth
 * handles it, so weak signups are rejected with the same message the frontend
 * shows. Error shape matches BetterAuth's `{ code, message, status }` so the
 * client surfaces `result.error.message`.
 *
 * Sign-in is intentionally untouched: existing accounts keep their passwords
 * and can still log in, and the internal seed API never goes through HTTP.
 */
export function validateSignupPasswordMiddleware(req, res, next) {
  if (req.method !== "POST") {
    return next();
  }

  const password = req.body?.password;
  if (typeof password !== "string" || password.length === 0) {
    // Let BetterAuth report its own missing-password error.
    return next();
  }

  const result = validateSignupPassword(password);
  if (!result.valid) {
    return res.status(400).json({
      code: "INVALID_PASSWORD",
      message: result.message,
      status: 400,
    });
  }

  return next();
}
