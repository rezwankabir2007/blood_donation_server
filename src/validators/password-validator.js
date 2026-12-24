/**
 * Signup password rules and strength scoring.
 *
 * Keep these identical to `blood_donation_client/src/lib/password-validation.ts`
 * so the frontend and backend validate passwords the same way.
 */

const PASSWORD_RULES = [
  {
    id: "length",
    phrase: "at least 8 characters",
    test: (password) => password.length >= 8,
  },
  {
    id: "uppercase",
    phrase: "an uppercase letter (A-Z)",
    test: (password) => /[A-Z]/.test(password),
  },
  {
    id: "lowercase",
    phrase: "a lowercase letter (a-z)",
    test: (password) => /[a-z]/.test(password),
  },
  {
    id: "number",
    phrase: "a number (0-9)",
    test: (password) => /[0-9]/.test(password),
  },
  {
    id: "special",
    phrase: "a special character (!@#$%^&* etc.)",
    test: (password) => /[^A-Za-z0-9]/.test(password),
  },
];

/**
 * @param {string} password
 * @returns {{ valid: boolean, unmet: string[] }}
 */
function checkPassword(password) {
  const unmet = PASSWORD_RULES.filter((rule) => !rule.test(password)).map(
    (rule) => rule.phrase,
  );
  return { valid: unmet.length === 0, unmet };
}

/** @param {string[]} unmet */
function formatUnmetRules(unmet) {
  if (unmet.length === 1) {
    return `Your password must include ${unmet[0]}.`;
  }
  return `Your password must include ${unmet.slice(0, -1).join(", ")}, and ${unmet[unmet.length - 1]}.`;
}

/**
 * @param {string} password
 * @returns {{ valid: boolean, message?: string }}
 */
function validateSignupPassword(password) {
  const { valid, unmet } = checkPassword(password);
  if (valid) {
    return { valid: true };
  }
  return { valid: false, message: formatUnmetRules(unmet) };
}

/**
 * Weak: fewer than 3 rules met. Medium: 3-4 rules. Strong: every rule met.
 *
 * @param {string} password
 * @returns {{ level: "weak" | "medium" | "strong", met: number, total: number }}
 */
function getPasswordStrength(password) {
  const met = PASSWORD_RULES.filter((rule) => rule.test(password)).length;
  const total = PASSWORD_RULES.length;
  const level = met === total ? "strong" : met >= 3 ? "medium" : "weak";
  return { level, met, total };
}

export {
  PASSWORD_RULES,
  checkPassword,
  formatUnmetRules,
  validateSignupPassword,
  getPasswordStrength,
};
