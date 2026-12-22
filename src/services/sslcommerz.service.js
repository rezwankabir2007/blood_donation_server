import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

const SESSION_URL = "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
const VALIDATION_URL = "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php";

export function isPublicHttpsBaseUrl(value) {
  try {
    const url = new URL(value);
    const privateHostSuffixes = [
      ".localhost",
      ".local",
      ".localdomain",
      ".internal",
      ".test",
      ".invalid",
      ".example",
    ];
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
      && !isIP(url.hostname)
      && url.hostname.includes(".")
      && url.hostname !== "example.com"
      && !url.hostname.endsWith(".example.com")
      && !["localhost", "localhost.localdomain"].includes(url.hostname)
      && !privateHostSuffixes.some((suffix) => url.hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

export function amountToPaisa(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 500000) {
    return null;
  }
  const paisa = Math.round(value * 100);
  return Math.abs(value * 100 - paisa) < 1e-8 ? paisa : null;
}

export function formatPaisa(paisa) {
  return (paisa / 100).toFixed(2);
}

export function parsePaisa(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const amount = String(value);
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function isVerifiedSslCommerzTransaction(result, expected) {
  if (!result || typeof result !== "object") return false;
  const status = typeof result.status === "string" ? result.status.toUpperCase() : "";
  const currency = result.currency || result.currency_type;
  return ["VALID", "VALIDATED"].includes(status)
    && result.tran_id === expected.tranId
    && result.store_id === expected.storeId
    && currency === "BDT"
    && parsePaisa(result.amount) === expected.amountPaisa
    && (!expected.validationId || result.val_id === expected.validationId);
}

export function verifySslCommerzIpn(payload, storePassword) {
  if (
    !payload
    || typeof payload.verify_key !== "string"
    || typeof payload.verify_sign !== "string"
    || !/^[a-f\d]{32}$/i.test(payload.verify_sign)
  ) {
    return false;
  }

  const keys = payload.verify_key.split(",").map((key) => key.trim());
  const requiredKeys = ["amount", "currency", "status", "store_id", "tran_id"];
  if (
    keys.length === 0
    || new Set(keys).size !== keys.length
    || requiredKeys.some((key) => !keys.includes(key))
    || keys.some((key) => !/^[a-zA-Z0-9_]+$/.test(key)
      || !Object.prototype.hasOwnProperty.call(payload, key))
    || keys.includes("store_passwd")
  ) {
    return false;
  }

  const values = keys.map((key) => [key, payload[key]]);
  values.push(["store_passwd", createHash("md5").update(storePassword).digest("hex")]);
  values.sort(([left], [right]) => left.localeCompare(right));
  const signature = createHash("md5")
    .update(values.map(([key, value]) => `${key}=${value}`).join("&"))
    .digest();
  const supplied = Buffer.from(payload.verify_sign, "hex");
  return supplied.length === signature.length && timingSafeEqual(supplied, signature);
}

async function readJson(response) {
  if (!response.ok) {
    throw new Error("SSLCommerz Sandbox returned an unsuccessful HTTP response.");
  }
  try {
    const data = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Invalid response shape.");
    }
    return data;
  } catch {
    throw new Error("SSLCommerz Sandbox returned an invalid response.");
  }
}

export function createSslCommerzService({
  storeId,
  storePassword,
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  if (!storeId || !storePassword) {
    throw new Error("SSLCommerz Sandbox credentials are not configured.");
  }

  return {
    async createSession(fields) {
      const body = new URLSearchParams();
      for (const [key, value] of Object.entries(fields)) {
        body.set(key, String(value));
      }
      body.set("store_id", storeId);
      body.set("store_passwd", storePassword);

      const response = await fetchImpl(SESSION_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await readJson(response);
      if (data.status !== "SUCCESS" || typeof data.GatewayPageURL !== "string") {
        throw new Error("SSLCommerz Sandbox did not create a payment session.");
      }

      let gatewayUrl;
      try {
        gatewayUrl = new URL(data.GatewayPageURL);
      } catch {
        throw new Error("SSLCommerz Sandbox returned an invalid gateway URL.");
      }
      if (gatewayUrl.protocol !== "https:" || gatewayUrl.hostname !== "sandbox.sslcommerz.com") {
        throw new Error("SSLCommerz Sandbox returned an untrusted gateway URL.");
      }
      return {
        gatewayUrl: gatewayUrl.toString(),
        sessionKey: typeof data.sessionkey === "string" ? data.sessionkey : undefined,
      };
    },

    async validateTransaction(validationId) {
      const url = new URL(VALIDATION_URL);
      url.searchParams.set("val_id", validationId);
      url.searchParams.set("store_id", storeId);
      url.searchParams.set("store_passwd", storePassword);
      url.searchParams.set("format", "json");

      const response = await fetchImpl(url, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return readJson(response);
    },
  };
}
