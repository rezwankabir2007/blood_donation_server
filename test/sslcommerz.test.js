import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  amountToPaisa,
  createSslCommerzService,
  formatPaisa,
  isPublicHttpsBaseUrl,
  isVerifiedSslCommerzTransaction,
  parsePaisa,
  verifySslCommerzIpn,
} from "../src/services/sslcommerz.service.js";

test("amount helpers enforce bounded BDT amounts with at most two decimals", () => {
  assert.equal(amountToPaisa(10), 1000);
  assert.equal(amountToPaisa(10.25), 1025);
  assert.equal(amountToPaisa(10.256), null);
  assert.equal(amountToPaisa(0.01), null);
  assert.equal(amountToPaisa(0), null);
  assert.equal(amountToPaisa(500001), null);
  assert.equal(formatPaisa(1025), "10.25");
  assert.equal(parsePaisa("10.25"), 1025);
  assert.equal(parsePaisa("10.256"), null);
});

test("payment callbacks require a public HTTPS base URL", () => {
  assert.equal(isPublicHttpsBaseUrl("https://payments.lifelinebd.com"), true);
  assert.equal(isPublicHttpsBaseUrl("https://payments.example.com"), false);
  assert.equal(isPublicHttpsBaseUrl("http://payments.example.com"), false);
  assert.equal(isPublicHttpsBaseUrl("https://localhost:5000"), false);
  assert.equal(isPublicHttpsBaseUrl("https://127.0.0.1"), false);
  assert.equal(isPublicHttpsBaseUrl("https://api.internal"), false);
  assert.equal(isPublicHttpsBaseUrl("https://api.test"), false);
});

test("verified transactions must match provider status, merchant, ID, amount, and currency", () => {
  const expected = {
    tranId: "lifeline-test-transaction",
    storeId: "sandbox-store",
    amountPaisa: 2500,
    validationId: "provider-validation-id",
  };
  const valid = {
    status: "VALID",
    store_id: "sandbox-store",
    tran_id: "lifeline-test-transaction",
    amount: "25.00",
    currency: "BDT",
    val_id: "provider-validation-id",
  };
  assert.equal(isVerifiedSslCommerzTransaction(valid, expected), true);
  assert.equal(isVerifiedSslCommerzTransaction({ ...valid, amount: "24.99" }, expected), false);
  assert.equal(isVerifiedSslCommerzTransaction({ ...valid, tran_id: "other" }, expected), false);
  assert.equal(isVerifiedSslCommerzTransaction({ ...valid, store_id: "other" }, expected), false);
  assert.equal(isVerifiedSslCommerzTransaction({ ...valid, currency: "USD" }, expected), false);
  assert.equal(isVerifiedSslCommerzTransaction({ ...valid, status: "FAILED" }, expected), false);
});

test("IPN signatures are checked and tampering is rejected", () => {
  const password = "local-sandbox-test-secret";
  const payload = {
    amount: "10.00",
    currency: "BDT",
    status: "VALID",
    store_id: "sandbox-store",
    tran_id: "transaction-1",
    val_id: "validation-1",
  };
  const keys = Object.keys(payload).sort();
  const hashedPassword = createHash("md5").update(password).digest("hex");
  const signedFields = [...keys.map((key) => [key, payload[key]]), ["store_passwd", hashedPassword]]
    .sort(([left], [right]) => left.localeCompare(right));
  const verifySign = createHash("md5")
    .update(signedFields.map(([key, value]) => `${key}=${value}`).join("&"))
    .digest("hex");
  const signed = { ...payload, verify_key: keys.join(","), verify_sign: verifySign };

  assert.equal(verifySslCommerzIpn(signed, password), true);
  assert.equal(verifySslCommerzIpn({ ...signed, amount: "10.01" }, password), false);
  assert.equal(verifySslCommerzIpn({ ...signed, verify_key: "amount,amount" }, password), false);
});

test("gateway session uses the fixed Sandbox endpoint and rejects other hosts", async () => {
  const requests = [];
  const service = createSslCommerzService({
    storeId: "sandbox-store",
    storePassword: "sandbox-password",
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      return {
        ok: true,
        json: async () => ({
          status: "SUCCESS",
          GatewayPageURL: "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=test",
          sessionkey: "session-key",
        }),
      };
    },
  });

  const result = await service.createSession({ total_amount: "10.00", currency: "BDT" });
  assert.equal(requests[0].url, "https://sandbox.sslcommerz.com/gwprocess/v4/api.php");
  assert.equal(requests[0].options.method, "POST");
  assert.equal(requests[0].options.body.get("store_id"), "sandbox-store");
  assert.equal(requests[0].options.body.get("store_passwd"), "sandbox-password");
  assert.equal(result.gatewayUrl, "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=test");
  assert.equal(result.sessionKey, "session-key");

  const untrusted = createSslCommerzService({
    storeId: "sandbox-store",
    storePassword: "sandbox-password",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        status: "SUCCESS",
        GatewayPageURL: "https://evil.example/checkout",
      }),
    }),
  });
  await assert.rejects(() => untrusted.createSession({}), /untrusted gateway URL/);
});

test("transaction validation uses the fixed Sandbox validation endpoint", async () => {
  let requestedUrl;
  const service = createSslCommerzService({
    storeId: "sandbox-store",
    storePassword: "sandbox-password",
    fetchImpl: async (url, options) => {
      requestedUrl = new URL(String(url));
      assert.equal(options.method, "GET");
      return { ok: true, json: async () => ({ status: "VALID" }) };
    },
  });

  assert.deepEqual(await service.validateTransaction("validation-1"), { status: "VALID" });
  assert.equal(
    requestedUrl.origin + requestedUrl.pathname,
    "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
  );
  assert.equal(requestedUrl.searchParams.get("val_id"), "validation-1");
  assert.equal(requestedUrl.searchParams.get("format"), "json");
});
