import test from "node:test";
import assert from "node:assert/strict";
import {
  PASSWORD_RULES,
  checkPassword,
  formatUnmetRules,
  getPasswordStrength,
  validateSignupPassword,
} from "../src/validators/password-validator.js";
import { validateSignupPasswordMiddleware } from "../src/middleware/validate-signup.js";

function runMiddleware(body, method = "POST") {
  const req = { method, body };
  const result = { nextCalled: false, response: null };
  const res = {
    status(code) {
      result.response = { code, body: null };
      return {
        json(payload) {
          result.response.body = payload;
          return payload;
        },
      };
    },
  };
  validateSignupPasswordMiddleware(req, res, () => {
    result.nextCalled = true;
  });
  return result;
}

test("password rules cover length, case, number and special character", () => {
  assert.equal(PASSWORD_RULES.length, 5);
  assert.equal(checkPassword("Str0ng!Pass").valid, true);
  assert.equal(checkPassword("Str0ng!Pass").unmet.length, 0);
});

test("weak passwords are rejected with every unmet rule listed", () => {
  const { valid, unmet } = checkPassword("weak");
  assert.equal(valid, false);
  assert.ok(unmet.includes("at least 8 characters"));
  assert.ok(unmet.includes("an uppercase letter (A-Z)"));
  assert.ok(unmet.includes("a number (0-9)"));
  assert.ok(unmet.includes("a special character (!@#$%^&* etc.)"));
  assert.ok(!unmet.includes("a lowercase letter (a-z)"));
});

test("messages are identical to the frontend formatUnmetRules wording", () => {
  assert.equal(
    formatUnmetRules(["at least 8 characters"]),
    "Your password must include at least 8 characters.",
  );
  assert.equal(
    formatUnmetRules(["an uppercase letter (A-Z)", "a number (0-9)"]),
    "Your password must include an uppercase letter (A-Z), and a number (0-9).",
  );
  const result = validateSignupPassword("short");
  assert.equal(result.valid, false);
  assert.equal(
    result.message,
    "Your password must include at least 8 characters, an uppercase letter (A-Z), a number (0-9), and a special character (!@#$%^&* etc.).",
  );
});

test("strength is weak, medium or strong by rules met", () => {
  assert.equal(getPasswordStrength("abcdefg").level, "weak");
  assert.equal(getPasswordStrength("Abcdefgh").level, "medium");
  assert.equal(getPasswordStrength("Abcdefg1").level, "medium");
  assert.equal(getPasswordStrength("Abcdefg1!").level, "strong");
  assert.equal(getPasswordStrength("Abcdefg1!").met, 5);
});

test("middleware rejects weak signup passwords with a BetterAuth-shaped 400", () => {
  const result = runMiddleware({ password: "weak" });
  assert.equal(result.nextCalled, false);
  assert.equal(result.response.code, 400);
  assert.equal(result.response.body.code, "INVALID_PASSWORD");
  assert.equal(result.response.body.status, 400);
  assert.equal(
    result.response.body.message,
    "Your password must include at least 8 characters, an uppercase letter (A-Z), a number (0-9), and a special character (!@#$%^&* etc.).",
  );
});

test("middleware passes strong signup passwords through to BetterAuth", () => {
  const result = runMiddleware({ password: "Str0ng!Pass" });
  assert.equal(result.nextCalled, true);
  assert.equal(result.response, null);
});

test("middleware leaves missing/empty passwords and non-signup requests alone", () => {
  assert.equal(runMiddleware({}).nextCalled, true);
  assert.equal(runMiddleware({ password: "" }).nextCalled, true);
  assert.equal(
    runMiddleware({ password: "weak" }, "GET").nextCalled,
    true,
  );
});
