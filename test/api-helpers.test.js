import test from "node:test";
import assert from "node:assert/strict";
import {
  adminUserUpdateSchema,
  buildDonorFilter,
  buildRequestFilter,
  canCoordinateRequest,
  contactMessageSchema,
  donationRequestSchema,
  donorSearchQuerySchema,
  fundingAvailability,
  isAllowedStatusTransition,
  isValidImagePayload,
  paginationFrom,
  profileUpdateSchema,
  publicDonor,
  requestListQuerySchema,
  sanitizedProfile,
  userListQuerySchema,
  volunteerAssignmentSchema,
} from "../src/utils/api-helpers.js";
import { createImgBBUploader } from "../src/services/image-upload.service.js";

test("profile updates allow validated profile fields but reject auth controls", () => {
  const parsed = profileUpdateSchema.safeParse({
    name: "  Alex Donor ",
    phone: "+৮৮০ ১৭১২-৩৪৫৬৭৮",
    address: "  10 Main Road ",
    isDonorPublic: true,
  });
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data, {
    name: "Alex Donor",
    phone: "+8801712345678",
    address: "10 Main Road",
    isDonorPublic: true,
  });
  assert.equal(profileUpdateSchema.safeParse({
    phone: " ০১৭ ১২৩৪ ৫৬৭৮ ",
  }).data.phone, "01712345678");
  assert.equal(profileUpdateSchema.safeParse({
    phone: "01712345678",
    bloodGroup: "",
    district: "",
    upazila: "",
    address: "",
  }).success, true);
  assert.equal(profileUpdateSchema.safeParse({ phone: "+88001712345678" }).success, false);
  assert.equal(profileUpdateSchema.safeParse({ role: "admin" }).success, false);
  assert.equal(profileUpdateSchema.safeParse({ isBlocked: true }).success, false);
  assert.equal(profileUpdateSchema.safeParse({ name: "x" }).success, false);
  assert.equal(profileUpdateSchema.safeParse({ isDonorPublic: "yes" }).success, false);
});

test("admin updates allow only valid role and block controls", () => {
  assert.deepEqual(adminUserUpdateSchema.parse({ role: "volunteer", isBlocked: true }), {
    role: "volunteer",
    isBlocked: true,
  });
  assert.equal(adminUserUpdateSchema.safeParse({ role: "owner" }).success, false);
  assert.equal(adminUserUpdateSchema.safeParse({ email: "attacker@example.com" }).success, false);
});

test("funding availability stays disabled even when credentials are configured", () => {
  assert.deepEqual(fundingAvailability(true), {
    records: [],
    configured: true,
    paymentReady: false,
  });
  assert.deepEqual(fundingAvailability(true, true), {
    records: [],
    configured: true,
    paymentReady: true,
  });
  assert.deepEqual(fundingAvailability(false), {
    records: [],
    configured: false,
    paymentReady: false,
  });
});

test("donation requests reject impossible dates, malformed locations, and unknown fields", () => {
  const valid = {
    recipientName: "A Donor",
    bloodGroup: "O+",
    hospital: "Central Hospital",
    district: "Dhaka",
    upazila: "Dhanmondi",
    donationDate: "2028-02-29",
  };
  assert.equal(donationRequestSchema.safeParse(valid).success, true);
  assert.equal(donationRequestSchema.safeParse({ ...valid, donationDate: "2027-02-29" }).success, false);
  assert.equal(donationRequestSchema.safeParse({ ...valid, district: " " }).success, false);
  assert.equal(donationRequestSchema.safeParse({ ...valid, isBlocked: true }).success, false);
  // The optional idempotency key is validated when present so a malformed
  // key can never bypass the unique (userId, clientRequestId) index.
  assert.equal(
    donationRequestSchema.safeParse({ ...valid, clientRequestId: "form-019abcde-1234" }).success,
    true,
  );
  assert.equal(donationRequestSchema.safeParse(valid).data.clientRequestId, undefined);
  assert.equal(
    donationRequestSchema.safeParse({ ...valid, clientRequestId: "short" }).success,
    false,
  );
  assert.equal(
    donationRequestSchema.safeParse({ ...valid, clientRequestId: 12345678 }).success,
    false,
  );
});

test("contact messages require a real email, a substantive message, and nothing extra", () => {
  const parsed = contactMessageSchema.safeParse({
    name: "  Curious Visitor ",
    email: "  Visitor@Example.COM ",
    message: "  I would like to know how to volunteer with Lifeline.  ",
  });
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data, {
    name: "Curious Visitor",
    email: "visitor@example.com",
    message: "I would like to know how to volunteer with Lifeline.",
  });
  assert.equal(contactMessageSchema.safeParse({ ...parsed.data, email: "not-an-email" }).success, false);
  assert.equal(contactMessageSchema.safeParse({ ...parsed.data, message: "too short" }).success, false);
  assert.equal(contactMessageSchema.safeParse({ ...parsed.data, name: "x" }).success, false);
  assert.equal(contactMessageSchema.safeParse({ ...parsed.data, phone: "+8801700000000" }).success, false);
});

test("request and donor filters validate pagination and escape search terms", () => {
  const query = requestListQuerySchema.parse({
    page: "3",
    limit: "10",
    status: "pending",
    district: "Dhaka",
    search: "A.*",
  });
  assert.deepEqual(paginationFrom(query), { page: 3, limit: 10, skip: 20 });
  const filter = buildRequestFilter(query);
  assert.equal(filter.status, "pending");
  assert.equal(filter.district.test("dhaka"), true);
  assert.equal(filter.$or[0].recipientName.test("A.*"), true);
  assert.equal(filter.$or[0].recipientName.test("Alex"), false);
  assert.equal(donorSearchQuerySchema.safeParse({ page: 1, limit: 101 }).success, false);
  assert.deepEqual(buildDonorFilter({}), {
    role: "donor",
    isBlocked: { $ne: true },
    isDonorPublic: true,
  });
  assert.equal(userListQuerySchema.safeParse({ role: "volunteer" }).success, true);
  assert.equal(userListQuerySchema.safeParse({ role: "owner" }).success, false);
  assert.equal(volunteerAssignmentSchema.safeParse({ volunteerId: "0123456789abcdef01234567" }).success, true);
  assert.equal(volunteerAssignmentSchema.safeParse({ volunteerId: null }).success, true);
  assert.equal(volunteerAssignmentSchema.safeParse({ volunteerId: "not-an-id" }).success, false);
});

test("public donor and sanitized account projections omit private and auth internals", () => {
  const user = {
    _id: { toString: () => "user-id" },
    name: "Donor",
    email: "private@example.com",
    phone: "private-phone",
    address: "private-address",
    role: "admin",
    isBlocked: true,
    sessionToken: "secret",
  };
  assert.deepEqual(publicDonor(user), {
    id: "user-id",
    name: "Donor",
    bloodGroup: undefined,
    district: undefined,
    upazila: undefined,
  });
  assert.equal("email" in publicDonor(user), false);
  assert.equal("phone" in publicDonor(user), false);
  const profile = sanitizedProfile(user);
  assert.equal(profile.phone, "private-phone");
  assert.equal(profile.address, "private-address");
  assert.equal(profile.isDonorPublic, false);
  assert.equal("sessionToken" in profile, false);
});

test("donation status transitions enforce role and terminal-state rules", () => {
  assert.equal(isAllowedStatusTransition("pending", "in-progress", "volunteer"), true);
  assert.equal(isAllowedStatusTransition("pending", "canceled", "donor"), true);
  assert.equal(isAllowedStatusTransition("pending", "done", "donor"), false);
  assert.equal(isAllowedStatusTransition("done", "canceled", "admin"), false);
  assert.equal(isAllowedStatusTransition("pending", "pending", "admin"), false);
  assert.equal(
    canCoordinateRequest(
      { id: "assigned-id", role: "volunteer" },
      { assignedVolunteerId: "assigned-id" },
    ),
    true,
  );
  // Volunteers coordinate status on ALL requests, not only assigned ones.
  assert.equal(
    canCoordinateRequest(
      { id: "other-id", role: "volunteer" },
      { assignedVolunteerId: "assigned-id" },
    ),
    true,
  );
  assert.equal(
    canCoordinateRequest(
      { id: "unassigned-id", role: "volunteer" },
      {},
    ),
    true,
  );
  assert.equal(
    canCoordinateRequest(
      { id: "donor-id", role: "donor" },
      { userId: "donor-id" },
    ),
    false,
  );
  assert.equal(
    canCoordinateRequest(
      { id: "admin-id", role: "admin" },
      { assignedVolunteerId: "assigned-id" },
    ),
    true,
  );
});

test("image upload validation checks MIME, file signature, and the 2 MB bound", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(isValidImagePayload("image/png", png), true);
  assert.equal(isValidImagePayload("image/jpeg", png), false);
  assert.equal(isValidImagePayload("image/svg+xml", png), false);
  assert.equal(isValidImagePayload("image/png", Buffer.alloc(2 * 1024 * 1024 + 1)), false);
});

test("ImgBB uploader uses injected provider calls and returns only a valid HTTPS URL", async () => {
  let called = false;
  const uploader = createImgBBUploader({
    apiKey: "test-only-key",
    fetchImpl: async (url, options) => {
      called = true;
      assert.equal(new URL(url).searchParams.get("key"), "test-only-key");
      assert.equal(options.method, "POST");
      assert.equal(options.body instanceof FormData, true);
      return {
        ok: true,
        json: async () => ({ success: true, data: { url: "https://images.example.test/photo.png" } }),
      };
    },
  });
  const imageUrl = await uploader(Buffer.from("fake-image"), "image/png");
  assert.equal(called, true);
  assert.equal(imageUrl, "https://images.example.test/photo.png");

  const failingUploader = createImgBBUploader({
    apiKey: "test-only-key",
    fetchImpl: async () => ({ ok: false }),
  });
  await assert.rejects(() => failingUploader(Buffer.from("x"), "image/png"), /Image provider/);
});
