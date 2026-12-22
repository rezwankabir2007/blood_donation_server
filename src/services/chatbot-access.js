import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";

export const CHATBOT_AGE_COOKIE = "lifeline_chatbot_age";
export const CHATBOT_AGE_SECONDS = 24 * 60 * 60;

export function isValidDateOfBirth(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function isAdultDateOfBirth(value, today = new Date()) {
  if (!isValidDateOfBirth(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  let age = today.getUTCFullYear() - year;
  if (
    today.getUTCMonth() + 1 < month
    || (today.getUTCMonth() + 1 === month && today.getUTCDate() < day)
  ) {
    age -= 1;
  }
  return age >= 18;
}

function signingKey(secret) {
  return createHmac("sha256", secret)
    .update("lifeline-chatbot-adult-access-v1")
    .digest();
}

export function createAdultAccessToken(secret) {
  return jwt.sign(
    { scope: "lifeline-chatbot", adult: true, processingConsent: true },
    signingKey(secret),
    {
      audience: "lifeline-chatbot",
      issuer: "lifeline-api",
      expiresIn: CHATBOT_AGE_SECONDS,
    },
  );
}

export function isAdultAccessTokenValid(token, secret) {
  if (typeof token !== "string" || !token) return false;
  try {
    const payload = jwt.verify(token, signingKey(secret), {
      audience: "lifeline-chatbot",
      issuer: "lifeline-api",
    });
    return typeof payload === "object"
      && payload.scope === "lifeline-chatbot"
      && payload.adult === true
      && payload.processingConsent === true;
  } catch {
    return false;
  }
}
