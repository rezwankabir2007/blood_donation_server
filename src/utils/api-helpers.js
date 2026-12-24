import { z } from "zod";

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
export const DONATION_STATUSES = ["pending", "in-progress", "done", "canceled"];
export const USER_ROLES = ["donor", "volunteer", "admin"];

const IMAGE_SIGNATURES = {
  "image/jpeg": (buffer) => buffer.length >= 3
    && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  "image/png": (buffer) => buffer.length >= 8
    && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/gif": (buffer) => buffer.length >= 6
    && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6)),
  "image/webp": (buffer) => buffer.length >= 12
    && buffer.toString("ascii", 0, 4) === "RIFF"
    && buffer.toString("ascii", 8, 12) === "WEBP",
};

const bloodGroupSchema = z.enum(BLOOD_GROUPS);
const locationSchema = z.string().trim().min(2).max(100).refine(
  (value) => !/[\u0000-\u001f\u007f]/.test(value),
  "Location contains unsupported characters.",
);
const optionalLocationSchema = z.union([locationSchema, z.literal("")]);
const dateSchema = z.string().refine(isValidDonationDate, "Enter a valid donation date (YYYY-MM-DD).");

function isHttpUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export const donationRequestSchema = z.object({
  recipientName: z.string().trim().min(2).max(100),
  bloodGroup: bloodGroupSchema,
  hospital: z.string().trim().min(2).max(160),
  district: locationSchema,
  upazila: locationSchema,
  donationDate: dateSchema,
  details: z.string().trim().max(1000).optional().default(""),
  // Optional idempotency key: one key identifies one logical form
  // submission, so retries replay the saved request instead of creating
  // a second one. Legitimate new requests carry a fresh key.
  clientRequestId: z.string().trim().min(8).max(64).optional(),
}).strict();

export const contactMessageSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  message: z.string().trim().min(10).max(2000),
}).strict();

export const donationRequestUpdateSchema = z.object({
  recipientName: z.string().trim().min(2).max(100).optional(),
  bloodGroup: bloodGroupSchema.optional(),
  hospital: z.string().trim().min(2).max(160).optional(),
  district: locationSchema.optional(),
  upazila: locationSchema.optional(),
  donationDate: dateSchema.optional(),
  details: z.string().trim().max(1000).optional(),
  status: z.enum(DONATION_STATUSES).optional(),
}).strict();

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  bloodGroup: z.union([bloodGroupSchema, z.literal("")]).optional(),
  district: optionalLocationSchema.optional(),
  upazila: optionalLocationSchema.optional(),
  phone: z.string().max(64).transform(normalizeBangladeshPhone)
    .refine((value) => value === "" || isValidBangladeshPhone(value), "Enter a valid Bangladesh mobile number.")
    .optional(),
  address: z.string().trim().min(2).max(300).refine(
    (value) => !/[\u0000-\u001f\u007f]/.test(value),
    "Address contains unsupported characters.",
  ).or(z.literal("")).optional(),
  isDonorPublic: z.boolean().optional(),
  image: z.union([
    z.string().trim().url().max(2048).refine(isHttpUrl, "Image must use HTTP or HTTPS."),
    z.literal(""),
  ]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "No supported profile fields were provided.",
});

export const adminUserUpdateSchema = z.object({
  role: z.enum(USER_ROLES).optional(),
  isBlocked: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "No supported user fields were provided.",
});

export const volunteerAssignmentSchema = z.object({
  volunteerId: z.string().regex(/^[\da-f]{24}$/i).nullable(),
}).strict();

export const userListQuerySchema = z.object({
  role: z.enum(USER_ROLES).optional(),
}).strict();

export const contactMessageListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

const paginationFields = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(100).optional(),
  bloodGroup: bloodGroupSchema.optional(),
  district: locationSchema.optional(),
  upazila: locationSchema.optional(),
};

export const requestListQuerySchema = z.object({
  ...paginationFields,
  status: z.enum(DONATION_STATUSES).optional(),
}).strict();

export const donorSearchQuerySchema = z.object(paginationFields).strict();

export function isValidDonationDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function normalizeBangladeshPhone(value) {
  return value
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
    .replace(/[\s()-]/gu, "");
}

export function isValidBangladeshPhone(value) {
  return /^(?:01[3-9]\d{8}|\+8801[3-9]\d{8})$/.test(value);
}

export function isValidImagePayload(contentType, buffer) {
  return Buffer.isBuffer(buffer)
    && buffer.length > 0
    && buffer.length <= 2 * 1024 * 1024
    && Boolean(IMAGE_SIGNATURES[contentType]?.(buffer));
}

export function paginationFrom(query) {
  return {
    page: query.page,
    limit: query.limit,
    skip: (query.page - 1) * query.limit,
  };
}

export function paginationResponse(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export function fundingAvailability(isConfigured, isReady = false) {
  return {
    records: [],
    configured: Boolean(isConfigured),
    paymentReady: Boolean(isReady),
  };
}

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function addLocationFilters(filter, query) {
  if (query.bloodGroup) filter.bloodGroup = query.bloodGroup;
  for (const field of ["district", "upazila"]) {
    if (query[field]) filter[field] = new RegExp(`^${escapeRegex(query[field])}$`, "i");
  }
}

export function buildRequestFilter(query) {
  const filter = {};
  if (query.status) filter.status = query.status;
  addLocationFilters(filter, query);
  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), "i");
    filter.$or = ["recipientName", "hospital", "district", "upazila"]
      .map((field) => ({ [field]: search }));
  }
  return filter;
}

export function buildDonorFilter(query) {
  const filter = {
    role: "donor",
    isBlocked: { $ne: true },
    isDonorPublic: true,
  };
  addLocationFilters(filter, query);
  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), "i");
    filter.$or = ["name", "district", "upazila"].map((field) => ({ [field]: search }));
  }
  return filter;
}

export function publicDonor(user) {
  return {
    id: user._id?.toString() || user.id,
    name: user.name,
    bloodGroup: user.bloodGroup,
    district: user.district,
    upazila: user.upazila,
  };
}

export function sanitizedProfile(user) {
  if (!user) return null;
  return {
    id: user._id?.toString() || user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    phone: user.phone,
    address: user.address,
    bloodGroup: user.bloodGroup,
    district: user.district,
    upazila: user.upazila,
    role: user.role || "donor",
    isBlocked: Boolean(user.isBlocked),
    isDonorPublic: user.isDonorPublic === true,
    createdAt: user.createdAt,
  };
}

export function isAllowedStatusTransition(current, next, role) {
  if (current === next) return false;
  if (role === "donor") return next === "canceled" && ["pending", "in-progress"].includes(current);
  if (!["volunteer", "admin"].includes(role)) return false;
  const transitions = {
    pending: ["in-progress", "canceled"],
    "in-progress": ["done", "canceled"],
    done: [],
    canceled: [],
  };
  return transitions[current]?.includes(next) ?? false;
}

export function canCoordinateRequest(user, request) {
  if (user.role === "admin") return true;
  // Volunteers coordinate status for every community request (the
  // assignment requires all-requests visibility); assignment itself stays
  // an admin-only control and is tracked separately on the document.
  return user.role === "volunteer" && typeof user.id === "string";
}
