import express, { Router } from "express";
import { randomBytes } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { database } from "../config/database.js";
import { env } from "../config/env.js";
import { requireAuth, requireRole, requireUnblocked } from "../middleware/require-auth.js";
import {
  CHATBOT_AGE_COOKIE,
  CHATBOT_AGE_SECONDS,
  createAdultAccessToken,
  isAdultAccessTokenValid,
  isAdultDateOfBirth,
  isValidDateOfBirth,
} from "../services/chatbot-access.js";
import { answerDonationFaq } from "../services/chatbot.service.js";
import { getBangladeshLocations } from "../services/locations.service.js";
import { createImgBBUploader } from "../services/image-upload.service.js";
import { createGeminiChatProvider } from "../services/gemini-chat-provider.js";
import { createOpenAIChatProvider } from "../services/openai-chat-provider.js";
import {
  amountToPaisa,
  createSslCommerzService,
  formatPaisa,
  isPublicHttpsBaseUrl,
  isVerifiedSslCommerzTransaction,
  parsePaisa,
  verifySslCommerzIpn,
} from "../services/sslcommerz.service.js";
import {
  adminUserUpdateSchema,
  buildDonorFilter,
  buildRequestFilter,
  canCoordinateRequest,
  contactMessageListQuerySchema,
  contactMessageSchema,
  donationRequestSchema,
  donationRequestUpdateSchema,
  donorSearchQuerySchema,
  fundingAvailability,
  isAllowedStatusTransition,
  isValidBangladeshPhone,
  isValidImagePayload,
  normalizeBangladeshPhone,
  paginationFrom,
  paginationResponse,
  profileUpdateSchema,
  publicDonor,
  requestListQuerySchema,
  sanitizedProfile,
  userListQuerySchema,
  volunteerAssignmentSchema,
} from "../utils/api-helpers.js";

const router = Router();
const requests = () => database.collection("donationRequests");
const users = () => database.collection("user");
const transactions = () => database.collection("transactions");
const contactMessages = () => database.collection("contactMessages");
const uploadImage = createImgBBUploader({ apiKey: env.IMGBB_API_KEY });
const sslCommerzService = env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD
  ? createSslCommerzService({
    storeId: env.SSLCOMMERZ_STORE_ID,
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD,
  })
  : null;
const paymentCallbackParser = express.urlencoded({
  extended: false,
  limit: "16kb",
  parameterLimit: 50,
});
const fundingInitiationSchema = z.object({
  amount: z.number().finite().positive().max(500000),
}).strict();
const sslCommerzReturnSchema = z.object({
  tran_id: z.string().trim().min(1).max(64),
  val_id: z.string().trim().min(1).max(128).optional(),
}).passthrough();
const sslCommerzIpnSchema = z.object({
  tran_id: z.string().trim().min(1).max(64),
  val_id: z.string().trim().min(1).max(128).optional(),
  verify_key: z.string().min(1).max(4096),
  verify_sign: z.string().regex(/^[a-f\d]{32}$/i),
  status: z.string().min(1).max(32),
  amount: z.string().min(1).max(32),
  currency: z.string().min(1).max(8),
  store_id: z.string().min(1).max(128),
}).passthrough();
const paymentReturnRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
const chatbotRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too Many Requests", message: "Please wait before sending another chatbot message." },
});
// The homepage contact form is public, so it gets its own tight budget
// on top of the shared /api window.
const contactRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too Many Requests", message: "Too many messages. Wait a moment and try again." },
});
const chatbotMessageSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  conversationId: z.string().uuid().optional(),
  history: z.array(z.object({
    role: z.enum(["assistant", "user"]),
    text: z.string().trim().min(1).max(1000),
  }).strict()).max(12).default([]),
}).strict();
const chatbotAgeSchema = z.object({
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  processingConsent: z.literal(true),
}).strict();
const openAIProvider = env.OPENAI_CHATBOT_ENABLED && env.OPENAI_API_KEY
  ? createOpenAIChatProvider({
    apiKey: env.OPENAI_API_KEY,
    model: env.OPENAI_MODEL,
  })
  : null;
// Google Gemini is the fallback live provider, used when OpenAI is not
// configured. Both are optional; without either the curated FAQ answers.
const geminiProvider = env.GEMINI_CHATBOT_ENABLED && env.GEMINI_API_KEY
  ? createGeminiChatProvider({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
  })
  : null;
const liveProvider = openAIProvider || geminiProvider;
const liveProviderName = openAIProvider ? "openai" : "gemini";
const liveProviderModel = openAIProvider ? env.OPENAI_MODEL : env.GEMINI_MODEL;
const imageUploadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

function serializeRequest(document, includeAssignment = false) {
  if (!document) return document;
  const publicFields = { ...document };
  const assignedVolunteerId = publicFields.assignedVolunteerId;
  delete publicFields.userId;
  delete publicFields.assignedVolunteerId;
  return {
    ...publicFields,
    id: document._id?.toString(),
    _id: document._id?.toString(),
    ...(includeAssignment ? { assignedVolunteerId: assignedVolunteerId ?? null } : {}),
  };
}

function isValidObjectId(id) {
  return ObjectId.isValid(id);
}

function sslCommerzReady() {
  return Boolean(
    sslCommerzService
    && isPublicHttpsBaseUrl(env.SSLCOMMERZ_CALLBACK_BASE_URL),
  );
}

function paymentCallbackUrls() {
  const origin = new URL(env.SSLCOMMERZ_CALLBACK_BASE_URL).origin;
  return {
    successUrl: new URL("/api/funding/callbacks/success", origin).toString(),
    failUrl: new URL("/api/funding/callbacks/fail", origin).toString(),
    cancelUrl: new URL("/api/funding/callbacks/cancel", origin).toString(),
    ipnUrl: new URL("/api/funding/callbacks/ipn", origin).toString(),
  };
}

function fundingReturnUrl(tranId) {
  const url = new URL("/funding", env.CLIENT_URL);
  if (tranId) url.searchParams.set("tran_id", tranId);
  return url.toString();
}

async function settleVerifiedPayment(transaction, callback) {
  if (!callback.val_id || !sslCommerzService) return false;
  if (transaction.status === "paid") {
    return transaction.validationId === callback.val_id;
  }

  const validation = await sslCommerzService.validateTransaction(callback.val_id);
  const expected = {
    tranId: transaction.tranId,
    storeId: env.SSLCOMMERZ_STORE_ID,
    amountPaisa: transaction.amountPaisa,
    validationId: callback.val_id,
  };
  if (!isVerifiedSslCommerzTransaction(validation, expected)) return false;

  const validationId = validation.val_id;
  const result = await transactions().updateOne(
    { _id: transaction._id, status: { $ne: "paid" } },
    {
      $set: {
        status: "paid",
        validationId,
        bankTransactionId: typeof validation.bank_tran_id === "string"
          ? validation.bank_tran_id
          : null,
        paidAt: new Date(),
        updatedAt: new Date(),
      },
    },
  );
  if (result.matchedCount) return true;

  const current = await transactions().findOne({ _id: transaction._id });
  return current?.status === "paid" && current.validationId === validationId;
}

function matchesSignedIpn(transaction, payload) {
  return payload.tran_id === transaction.tranId
    && payload.store_id === env.SSLCOMMERZ_STORE_ID
    && payload.currency === "BDT"
    && parsePaisa(payload.amount) === transaction.amountPaisa;
}

async function markSignedNonSuccessIpn(transaction, payload) {
  if (!matchesSignedIpn(transaction, payload)) return false;
  const status = payload.status.toUpperCase();
  const nextStatus = status === "FAILED"
    ? "failed"
    : ["CANCELLED", "CANCELED"].includes(status)
      ? "cancelled"
      : null;
  if (!nextStatus) return false;
  if (transaction.status === "paid" || transaction.status === nextStatus) {
    return true;
  }

  const result = await transactions().updateOne(
    { _id: transaction._id, status: { $nin: ["paid", nextStatus] } },
    {
      $set: {
        status: nextStatus,
        providerStatus: status,
        updatedAt: new Date(),
      },
    },
  );
  if (result.matchedCount) return true;
  const current = await transactions().findOne({ _id: transaction._id });
  return current?.status === "paid"
    || current?.status === nextStatus;
}

async function processSslCommerzReturn(payload) {
  const transaction = await transactions().findOne({ tranId: payload.tran_id });
  if (!transaction) return false;
  if (!payload.val_id) return transaction.status === "paid";
  return settleVerifiedPayment(transaction, payload);
}

async function handleSslCommerzReturn(req, res) {
  if (!sslCommerzReady()) {
    return res.redirect(303, fundingReturnUrl());
  }
  const parsed = sslCommerzReturnSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.redirect(303, fundingReturnUrl());
  }
  try {
    await processSslCommerzReturn(parsed.data);
    return res.redirect(303, fundingReturnUrl(parsed.data.tran_id));
  } catch (error) {
    console.error("SSLCommerz Sandbox return verification failed", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return res.redirect(303, fundingReturnUrl(parsed.data.tran_id));
  }
}

function queryError(res, error) {
  return res.status(400).json({
    error: "Validation Error",
    message: error.issues[0]?.message || "Invalid query parameters.",
  });
}

function validationError(res, error, fallback) {
  return res.status(400).json({
    error: "Validation Error",
    message: error.issues[0]?.message || fallback,
  });
}

router.get("/donation-requests", async (req, res, next) => {
  try {
    const parsed = requestListQuerySchema.safeParse(req.query);
    if (!parsed.success) return queryError(res, parsed.error);
    const query = parsed.data;
    const filter = buildRequestFilter(query);
    const { page, limit, skip } = paginationFrom(query);
    const [rows, total] = await Promise.all([
      requests().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      requests().countDocuments(filter),
    ]);
    res.json({
      requests: rows.map((document) => serializeRequest(document)),
      pagination: paginationResponse(page, limit, total),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/donation-requests/my", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    const parsed = requestListQuerySchema.safeParse(req.query);
    if (!parsed.success) return queryError(res, parsed.error);
    const query = parsed.data;
    const filter = { ...buildRequestFilter(query), userId: req.user.id };
    const { page, limit, skip } = paginationFrom(query);
    const [rows, total] = await Promise.all([
      requests().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      requests().countDocuments(filter),
    ]);
    res.json({
      requests: rows.map((document) => serializeRequest(document)),
      pagination: paginationResponse(page, limit, total),
    });
  } catch (error) {
    next(error);
  }
});

router.get(
  "/donation-requests/coordination",
  requireAuth,
  requireRole("admin", "volunteer"),
  async (req, res, next) => {
    try {
      const parsed = requestListQuerySchema.safeParse(req.query);
      if (!parsed.success) return queryError(res, parsed.error);
      const query = parsed.data;
      const filter = buildRequestFilter(query);
      // Volunteers see every community request (assignment no longer
      // gates visibility); status, search, and pagination filters still
      // apply exactly as they do for admins.
      const { page, limit, skip } = paginationFrom(query);
      const [rows, total] = await Promise.all([
        requests().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
        requests().countDocuments(filter),
      ]);
      res.json({
        requests: rows.map((document) =>
          serializeRequest(document, req.user.role === "admin"),
        ),
        pagination: paginationResponse(page, limit, total),
      });
    } catch (error) {
      next(error);
    }
  },
);

router.post("/donation-requests", requireAuth, requireRole("donor"), requireUnblocked, async (req, res, next) => {
  let clientRequestId;
  try {
    const parsed = donationRequestSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error, "Invalid donation request.");
    clientRequestId = parsed.data.clientRequestId;
    // One donor may hold several different active requests. Duplicate
    // protection is limited to accidental resubmits of the same form,
    // detected through the optional clientRequestId idempotency key.
    const now = new Date();
    const document = {
      ...parsed.data,
      description: parsed.data.details,
      status: "pending",
      userId: req.user.id,
      createdAt: now,
      updatedAt: now,
    };
    const result = await requests().insertOne(document);
    res.status(201).json({ request: serializeRequest({ ...document, _id: result.insertedId }) });
  } catch (error) {
    if (error?.code === 11000 && clientRequestId) {
      // Same idempotency key seen before: replay the saved request so a
      // retried submission never creates a duplicate record.
      const existing = await requests().findOne({
        userId: req.user.id,
        clientRequestId,
      });
      if (existing) return res.status(200).json({ request: serializeRequest(existing) });
      return res.status(409).json({
        error: "Conflict",
        message: "This submission was already received. Reload the request list before submitting again.",
      });
    }
    next(error);
  }
});

router.get("/donation-requests/:id", async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const document = await requests().findOne({ _id: new ObjectId(req.params.id) });
    if (!document) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    res.json({ request: serializeRequest(document) });
  } catch (error) {
    next(error);
  }
});

router.patch("/donation-requests/:id", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const _id = new ObjectId(req.params.id);
    const existing = await requests().findOne({ _id });
    if (!existing) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const isOwner = req.user.role === "donor" && existing.userId === req.user.id;
    const canCoordinate = canCoordinateRequest(req.user, existing);
    if (!isOwner && !canCoordinate) {
      return res.status(403).json({ error: "Forbidden", message: "You cannot modify this request." });
    }

    const parsed = donationRequestUpdateSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error, "Invalid request update.");
    const { status, ...editableFields } = parsed.data;
    if (Object.keys(editableFields).length && !isOwner) {
      return res.status(403).json({ error: "Forbidden", message: "Only the request owner can edit request details." });
    }
    if (Object.keys(editableFields).length && existing.status !== "pending") {
      return res.status(409).json({ error: "Conflict", message: "Only pending requests can be edited." });
    }
    const update = { ...editableFields };
    if (editableFields.details !== undefined) update.description = editableFields.details;
    if (status !== undefined) {
      if (!isAllowedStatusTransition(existing.status, status, req.user.role)) {
        return res.status(409).json({ error: "Conflict", message: "This status transition is not allowed." });
      }
      update.status = status;
    }
    if (!Object.keys(update).length) {
      return res.status(400).json({ error: "Validation Error", message: "No supported fields were provided." });
    }
    update.updatedAt = new Date();
    const updateFilter = { _id, status: existing.status };
    if (isOwner) updateFilter.userId = req.user.id;
    // Volunteers may update status on any request, so no assignment
    // filter is applied here; the optimistic status guard above still
    // prevents concurrent stale writes.
    const result = await requests().updateOne(updateFilter, { $set: update });
    if (!result.matchedCount) {
      return res.status(409).json({
        error: "Conflict",
        message: "The request changed before your update could be saved. Reload and try again.",
      });
    }
    const document = await requests().findOne({ _id });
    res.json({ request: serializeRequest(document, req.user.role === "admin") });
  } catch (error) {
    next(error);
  }
});

router.patch(
  "/donation-requests/:id/assignment",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
      }
      const parsed = volunteerAssignmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return validationError(res, parsed.error, "Choose a valid volunteer or clear the assignment.");
      }

      const _id = new ObjectId(req.params.id);
      const existing = await requests().findOne({ _id });
      if (!existing) {
        return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
      }
      const { volunteerId } = parsed.data;
      if (volunteerId && !["pending", "in-progress"].includes(existing.status)) {
        return res.status(409).json({
          error: "Conflict",
          message: "Only active donation requests can be assigned.",
        });
      }

      if (volunteerId) {
        const volunteer = await users().findOne({
          _id: new ObjectId(volunteerId),
          role: "volunteer",
          isBlocked: { $ne: true },
        }, { projection: { _id: 1 } });
        if (!volunteer) {
          return res.status(404).json({
            error: "Not Found",
            message: "An active volunteer with that ID was not found.",
          });
        }
      }

      const update = volunteerId
        ? { $set: { assignedVolunteerId: volunteerId, updatedAt: new Date() } }
        : { $unset: { assignedVolunteerId: "" }, $set: { updatedAt: new Date() } };
      const filter = { _id, status: existing.status };
      const result = await requests().updateOne(filter, update);
      if (!result.matchedCount) {
        return res.status(409).json({
          error: "Conflict",
          message: "The request changed before the assignment could be saved. Reload and try again.",
        });
      }

      const document = await requests().findOne({ _id });
      res.json({ request: serializeRequest(document, true) });
    } catch (error) {
      next(error);
    }
  },
);

router.delete("/donation-requests/:id", requireAuth, requireRole("donor"), requireUnblocked, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const _id = new ObjectId(req.params.id);
    const result = await requests().deleteOne({ _id, userId: req.user.id });
    if (!result.deletedCount) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found or you do not own it." });
    }
    res.json({ status: "deleted" });
  } catch (error) {
    next(error);
  }
});

// Public Bangladesh district/upazila reference data for search and forms.
router.get("/locations", async (req, res, next) => {
  try {
    const districts = await getBangladeshLocations();
    res.json({ districts, count: districts.length });
  } catch (error) {
    next(error);
  }
});

// Homepage contact form: public, validated, rate-limited, and persisted
// to MongoDB so the project team can follow up. No secrets are echoed.
router.post("/contact", contactRateLimit, async (req, res, next) => {
  try {
    const parsed = contactMessageSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error, "Invalid contact message.");
    const result = await contactMessages().insertOne({
      ...parsed.data,
      createdAt: new Date(),
    });
    res.status(201).json({
      message: "Thanks for reaching out. Your message has been received and the team will review it.",
      id: result.insertedId.toString(),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/contact-messages", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const parsed = contactMessageListQuerySchema.safeParse(req.query);
    if (!parsed.success) return queryError(res, parsed.error);
    const { page, limit, skip } = paginationFrom(parsed.data);
    const [rows, total] = await Promise.all([
      contactMessages().find({}, {
        projection: { name: 1, email: 1, message: 1, createdAt: 1 },
      }).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      contactMessages().countDocuments({}),
    ]);
    res.json({
      messages: rows.map((row) => ({
        id: row._id.toString(),
        name: row.name,
        email: row.email,
        message: row.message,
        createdAt: row.createdAt,
      })),
      pagination: paginationResponse(page, limit, total),
    });
  } catch (error) {
    next(error);
  }
});

router.delete("/contact-messages/:id", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    if (!/^[\da-f]{24}$/i.test(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "Contact message not found." });
    }
    const result = await contactMessages().deleteOne({ _id: new ObjectId(req.params.id) });
    if (!result.deletedCount) {
      return res.status(404).json({ error: "Not Found", message: "Contact message not found." });
    }
    res.json({ status: "deleted" });
  } catch (error) {
    next(error);
  }
});

router.get("/donors/search", async (req, res, next) => {
  try {
    const parsed = donorSearchQuerySchema.safeParse(req.query);
    if (!parsed.success) return queryError(res, parsed.error);
    const query = parsed.data;
    const filter = buildDonorFilter(query);
    const { page, limit, skip } = paginationFrom(query);
    const [rows, total] = await Promise.all([
      users().find(filter, {
        projection: { name: 1, bloodGroup: 1, district: 1, upazila: 1 },
      }).sort({ name: 1 }).skip(skip).limit(limit).toArray(),
      users().countDocuments(filter),
    ]);
    res.json({
      donors: rows.map(publicDonor),
      pagination: paginationResponse(page, limit, total),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/users", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const parsed = userListQuerySchema.safeParse(req.query);
    if (!parsed.success) return queryError(res, parsed.error);
    const filter = parsed.data.role ? { role: parsed.data.role } : {};
    const rows = await users().find(filter).sort({ createdAt: -1 }).limit(500).toArray();
    res.json({ users: rows.map(sanitizedProfile) });
  } catch (error) {
    next(error);
  }
});

router.patch("/users/me", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error, "Invalid profile update.");
    if (!isValidObjectId(req.user.id)) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    const _id = new ObjectId(req.user.id);
    const result = await users().updateOne({ _id }, { $set: parsed.data });
    if (!result.matchedCount) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    const user = await users().findOne({ _id });
    res.json({
      status: "updated",
      matched: result.matchedCount,
      modified: result.modifiedCount,
      user: sanitizedProfile(user),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/users/me/image", requireAuth, requireUnblocked, imageUploadRateLimit, async (req, res, next) => {
  try {
    const contentType = req.get("content-type")?.split(";")[0].trim().toLowerCase();
    const buffer = req.body;
    if (!isValidImagePayload(contentType, buffer)) {
      return res.status(400).json({
        error: "Validation Error",
        message: "Send a supported image with a valid file signature no larger than 2 MB.",
      });
    }
    if (!env.IMGBB_API_KEY) {
      return res.status(503).json({ error: "Image upload unavailable", message: "Image uploads are not configured." });
    }
    if (!isValidObjectId(req.user.id)) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    const image = await uploadImage(buffer, contentType);
    const _id = new ObjectId(req.user.id);
    const result = await users().updateOne({ _id }, { $set: { image } });
    if (!result.matchedCount) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    const user = await users().findOne({ _id });
    res.json({ status: "updated", user: sanitizedProfile(user) });
  } catch (error) {
    if (error?.name === "AbortError") {
      return res.status(502).json({ error: "Image upload failed", message: "The image provider timed out." });
    }
    if (error instanceof TypeError && error.message.includes("fetch")) {
      return res.status(502).json({ error: "Image upload failed", message: "The image provider could not be reached." });
    }
    if (error?.message?.startsWith("Image provider")) {
      return res.status(502).json({ error: "Image upload failed", message: "The image provider could not process the upload." });
    }
    next(error);
  }
});

router.patch("/users/:id", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const parsed = adminUserUpdateSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error, "Invalid user update.");
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    const _id = new ObjectId(req.params.id);
    const isSelf = isValidObjectId(req.user.id) && _id.equals(new ObjectId(req.user.id));
    if (isSelf && (parsed.data.isBlocked === true || (parsed.data.role && parsed.data.role !== "admin"))) {
      return res.status(400).json({ error: "Validation Error", message: "You cannot block or demote your own account." });
    }
    const result = await users().updateOne({ _id }, { $set: parsed.data });
    if (!result.matchedCount) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    // Blocking takes effect immediately: end every active session so the
    // account cannot keep using an already-issued cookie.
    if (parsed.data.isBlocked === true) {
      await database.collection("session").deleteMany({ userId: _id });
    }
    const user = await users().findOne({ _id });
    res.json({
      status: "updated",
      matched: result.matchedCount,
      modified: result.modifiedCount,
      user: sanitizedProfile(user),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/dashboard/stats", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const [totalUsers, totalDonationRequests, pendingDonationRequests, totalDonors, funding] =
      await Promise.all([
        users().countDocuments({}),
        requests().countDocuments({}),
        requests().countDocuments({ status: "pending" }),
        users().countDocuments({ role: "donor", isBlocked: { $ne: true } }),
        transactions()
          .aggregate([
            { $match: { status: "paid" } },
            { $group: { _id: null, totalPaisa: { $sum: "$amountPaisa" } } },
          ])
          .toArray(),
      ]);
    const totalPaisa = Number(funding[0]?.totalPaisa ?? 0);
    res.json({
      stats: {
        totalUsers,
        totalDonors,
        totalDonationRequests,
        pendingDonationRequests,
        // Verified paid transactions, converted from paisa to BDT.
        totalFunding: Number.isFinite(totalPaisa) ? Math.round(totalPaisa) / 100 : 0,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/funding", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    const records = await transactions().find(
      { userId: req.user.id },
      { projection: { tranId: 1, amountPaisa: 1, currency: 1, status: 1, createdAt: 1 } },
    ).sort({ createdAt: -1 }).limit(30).toArray();
    res.json({
      ...fundingAvailability(
        Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD),
        sslCommerzReady(),
      ),
      records: records.map((record) => ({
        id: record.tranId,
        amount: formatPaisa(record.amountPaisa),
        currency: record.currency,
        status: record.status,
        createdAt: record.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/funding/initiate", requireAuth, requireUnblocked, async (req, res, next) => {
  if (!sslCommerzReady()) {
    return res.status(503).json({
      error: "Sandbox payment unavailable",
      message: "Configure a public HTTPS callback base URL before starting a Sandbox payment. No payment was initiated.",
    });
  }
  const parsed = fundingInitiationSchema.safeParse(req.body);
  if (!parsed.success) {
    return validationError(res, parsed.error, "Enter a valid contribution amount.");
  }
  const amountPaisa = amountToPaisa(parsed.data.amount);
  if (amountPaisa === null) {
    return res.status(400).json({
      error: "Validation Error",
      message: "Enter an amount from BDT 1 to BDT 500,000 with no more than two decimal places.",
    });
  }

  const phone = normalizeBangladeshPhone(
    typeof req.user.phone === "string" ? req.user.phone : "",
  );
  const name = typeof req.user.name === "string" ? req.user.name.trim() : "";
  const email = typeof req.user.email === "string" ? req.user.email.trim() : "";
  const address = typeof req.user.address === "string" ? req.user.address.trim() : "";
  const district = typeof req.user.district === "string" ? req.user.district.trim() : "";
  if (
    !name
    || !email
    || !address
    || !district
    || !isValidBangladeshPhone(phone)
  ) {
    return res.status(400).json({
      error: "Profile incomplete",
      message: "Add your name, valid Bangladesh phone number, address, and district to your profile before contributing.",
    });
  }

  const tranId = `lf_${randomBytes(12).toString("hex")}`;
  const now = new Date();
  const transaction = {
    tranId,
    userId: req.user.id,
    amountPaisa,
    currency: "BDT",
    status: "initiating",
    createdAt: now,
    updatedAt: now,
  };

  try {
    await transactions().insertOne(transaction);
  } catch (error) {
    return next(error);
  }

  const callbacks = paymentCallbackUrls();
  try {
    const session = await sslCommerzService.createSession({
      total_amount: formatPaisa(amountPaisa),
      currency: "BDT",
      tran_id: tranId,
      success_url: callbacks.successUrl,
      fail_url: callbacks.failUrl,
      cancel_url: callbacks.cancelUrl,
      ipn_url: callbacks.ipnUrl,
      cus_name: name,
      cus_email: email,
      cus_phone: phone,
      cus_add1: address,
      cus_city: district,
      cus_country: "Bangladesh",
      shipping_method: "NO",
      emi_option: 0,
      num_of_item: 1,
      product_name: "Lifeline contribution",
      product_category: "Donation",
      product_profile: "general",
    });
    const update = await transactions().updateOne(
      { tranId, status: "initiating" },
      { $set: { status: "pending", updatedAt: new Date() } },
    );
    if (!update.matchedCount) {
      return res.status(409).json({
        error: "Payment session unavailable",
        message: "The payment session could not be safely recorded.",
      });
    }
    return res.status(201).json({
      gatewayUrl: session.gatewayUrl,
      transactionId: tranId,
    });
  } catch (error) {
    await transactions().updateOne(
      { tranId, status: "initiating" },
      { $set: { status: "initiation_failed", updatedAt: new Date() } },
    );
    console.error("SSLCommerz Sandbox session creation failed", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return res.status(502).json({
      error: "Sandbox payment initiation failed",
      message: "SSLCommerz Sandbox did not create a payment session. No payment was marked successful.",
    });
  }
});

router.post(
  "/funding/callbacks/success",
  paymentCallbackParser,
  paymentReturnRateLimit,
  handleSslCommerzReturn,
);
router.post(
  "/funding/callbacks/fail",
  paymentCallbackParser,
  paymentReturnRateLimit,
  handleSslCommerzReturn,
);
router.post(
  "/funding/callbacks/cancel",
  paymentCallbackParser,
  paymentReturnRateLimit,
  handleSslCommerzReturn,
);

router.post(
  "/funding/callbacks/ipn",
  paymentCallbackParser,
  paymentReturnRateLimit,
  async (req, res) => {
    if (!sslCommerzReady()) {
      return res.status(503).json({
        error: "Sandbox callback unavailable",
        message: "The public Sandbox callback configuration is incomplete.",
      });
    }
    const parsed = sslCommerzIpnSchema.safeParse(req.body);
    if (!parsed.success || !verifySslCommerzIpn(
      parsed.data,
      env.SSLCOMMERZ_STORE_PASSWORD,
    )) {
      return res.status(400).json({
        error: "Invalid payment notification",
        message: "The payment notification could not be authenticated.",
      });
    }

    try {
      const payload = parsed.data;
      const transaction = await transactions().findOne({ tranId: payload.tran_id });
      if (!transaction) {
        return res.status(404).json({
          error: "Unknown transaction",
          message: "No matching payment attempt was found.",
        });
      }

      const status = payload.status.toUpperCase();
      if (["VALID", "VALIDATED"].includes(status)) {
        const verified = await settleVerifiedPayment(transaction, payload);
        if (!verified) {
          return res.status(422).json({
            error: "Payment verification failed",
            message: "The provider transaction did not match this payment attempt.",
          });
        }
      } else if (!await markSignedNonSuccessIpn(transaction, payload)) {
        return res.status(422).json({
          error: "Payment notification rejected",
          message: "The provider transaction did not match this payment attempt.",
        });
      }

      return res.status(200).json({ status: "accepted" });
    } catch (error) {
      console.error("SSLCommerz Sandbox IPN processing failed", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      return res.status(502).json({
        error: "Payment verification unavailable",
        message: "The notification was not marked successful; provider verification can be retried.",
      });
    }
  },
);

function chatbotAgeVerified(req) {
  const token = req.get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${CHATBOT_AGE_COOKIE}=`))
    ?.slice(CHATBOT_AGE_COOKIE.length + 1);
  return isAdultAccessTokenValid(token, env.JWT_SECRET);
}

router.get("/chatbot/status", (req, res) => {
  res.json({
    providerConfigured: Boolean(liveProvider),
    ageVerified: Boolean(liveProvider && chatbotAgeVerified(req)),
  });
});

router.post("/chatbot/age-verification", chatbotRateLimit, (req, res) => {
  if (!liveProvider) {
    return res.status(503).json({
      error: "Live AI unavailable",
      message: "The live AI assistant is not configured.",
    });
  }
  const parsed = chatbotAgeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Validation Error",
      message: "Enter a valid date of birth and accept the AI processing notice.",
    });
  }
  if (!isValidDateOfBirth(parsed.data.dateOfBirth)) {
    return res.status(400).json({
      error: "Validation Error",
      message: "Enter a real calendar date.",
    });
  }
  if (!isAdultDateOfBirth(parsed.data.dateOfBirth)) {
    return res.status(403).json({
      error: "Age Restricted",
      message: "Live AI chat is available only to adults aged 18 or older.",
    });
  }

  const token = createAdultAccessToken(env.JWT_SECRET);
  const production = process.env.NODE_ENV === "production";
  const secure = production ? "; Secure" : "";
  const sameSite = production ? "None" : "Lax";
  res.setHeader(
    "Set-Cookie",
    `${CHATBOT_AGE_COOKIE}=${token}; HttpOnly; SameSite=${sameSite}; Path=/api/chatbot; Max-Age=${CHATBOT_AGE_SECONDS}${secure}`,
  );
  return res.json({ status: "verified", expiresIn: CHATBOT_AGE_SECONDS });
});

function sendChatbotError(res, error) {
  const status = error?.statusCode === 429 ? 503 : 502;
  const message = error?.statusCode === 401 || error?.statusCode === 403
    ? "The live AI provider is not authorized. Check the server-side provider configuration."
    : error?.statusCode === 400 || error?.statusCode === 404
      ? "The live AI provider rejected its configuration. Verify the configured provider model and the request settings."
    : error?.statusCode === 429
      ? "The live AI provider is rate-limiting requests. Try again shortly."
      : error?.name === "AbortError" || error?.name === "TimeoutError"
        ? "The live AI request timed out. No complete answer was generated."
        : "The live AI service could not complete this request. No answer was generated.";
  if (!res.headersSent) {
    return res.status(status).json({ error: "Live AI request failed", message });
  }
  res.write(`event: error\ndata: ${JSON.stringify({ message })}\n\n`);
  return res.end();
}

router.post("/chatbot", chatbotRateLimit, async (req, res) => {
  const parsed = chatbotMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Validation Error",
      message: "Enter a message of at most 1000 characters and no more than 12 prior turns.",
    });
  }

  if (!liveProvider || !chatbotAgeVerified(req)) {
    return res.json({
      ...answerDonationFaq(parsed.data.message),
      ...(liveProvider ? { ageVerificationRequired: true } : {}),
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    const messages = [
      ...parsed.data.history.map(({ role, text }) => ({ role, content: text })),
      { role: "user", content: parsed.data.message },
    ];
    const stream = liveProvider.stream({
      messages,
      signal: controller.signal,
    });

    res.status(200);
    res.set({
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    let usage = null;
    for await (const event of stream) {
      if (event.type === "delta") {
        res.write(`event: delta\ndata: ${JSON.stringify({ text: event.text })}\n\n`);
      } else if (event.type === "usage") {
        usage = event;
      }
    }
    console.info("Lifeline chatbot provider usage", {
      model: liveProviderModel,
      provider: liveProviderName,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
    });
    res.write(`event: done\ndata: ${JSON.stringify({ mode: liveProviderName })}\n\n`);
    return res.end();
  } catch (error) {
    if (res.destroyed) return;
    console.warn("Lifeline chatbot provider request failed", {
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
      errorType: typeof error?.name === "string" ? error.name : "Error",
    });
    return sendChatbotError(res, error);
  } finally {
    clearTimeout(timeout);
  }
});

export default router;
