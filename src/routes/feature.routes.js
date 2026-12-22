import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { ObjectId } from "mongodb";
import { database } from "../config/database.js";
import { env } from "../config/env.js";
import { requireAuth, requireRole, requireUnblocked } from "../middleware/require-auth.js";
import { createImgBBUploader } from "../services/image-upload.service.js";
import {
  adminUserUpdateSchema,
  buildDonorFilter,
  buildRequestFilter,
  donationRequestSchema,
  donationRequestUpdateSchema,
  donorSearchQuerySchema,
  fundingAvailability,
  isAllowedStatusTransition,
  isValidImagePayload,
  paginationFrom,
  paginationResponse,
  profileUpdateSchema,
  publicDonor,
  requestListQuerySchema,
  sanitizedProfile,
} from "../utils/api-helpers.js";

const router = Router();
const requests = () => database.collection("donationRequests");
const users = () => database.collection("user");
const uploadImage = createImgBBUploader({ apiKey: env.IMGBB_API_KEY });
const chatbotRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too Many Requests", message: "Please wait before sending another chatbot message." },
});
const imageUploadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

function serializeRequest(document) {
  if (!document) return document;
  return {
    ...document,
    id: document._id?.toString(),
    _id: document._id?.toString(),
  };
}

function isValidObjectId(id) {
  return ObjectId.isValid(id);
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
      requests: rows.map(serializeRequest),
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
      requests: rows.map(serializeRequest),
      pagination: paginationResponse(page, limit, total),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/donation-requests", requireAuth, requireRole("donor"), requireUnblocked, async (req, res, next) => {
  try {
    const parsed = donationRequestSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error, "Invalid donation request.");
    const activeRequest = await requests().findOne({
      userId: req.user.id,
      status: { $in: ["pending", "in-progress"] },
    });
    if (activeRequest) {
      return res.status(409).json({
        error: "Conflict",
        message: "You already have an active donation request.",
      });
    }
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
    if (error?.code === 11000) {
      return res.status(409).json({
        error: "Conflict",
        message: "You already have an active donation request.",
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
    const canCoordinate = ["volunteer", "admin"].includes(req.user.role);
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
    const result = await requests().updateOne({ _id }, { $set: update });
    if (!result.matchedCount) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const document = await requests().findOne({ _id });
    res.json({ request: serializeRequest(document) });
  } catch (error) {
    next(error);
  }
});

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
    const rows = await users().find({}).sort({ createdAt: -1 }).limit(500).toArray();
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
    const [totalUsers, totalDonationRequests, pendingDonationRequests, totalDonors] = await Promise.all([
      users().countDocuments({}),
      requests().countDocuments({}),
      requests().countDocuments({ status: "pending" }),
      users().countDocuments({ role: "donor", isBlocked: { $ne: true } }),
    ]);
    res.json({
      stats: {
        totalUsers,
        totalDonors,
        totalDonationRequests,
        pendingDonationRequests,
        totalFunding: 0,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/funding", requireAuth, requireUnblocked, (req, res) => {
  res.json(fundingAvailability(Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD)));
});

router.post("/funding/initiate", requireAuth, requireRole("admin"), (req, res) => {
  res.status(503).json({
    error: "Payment integration unavailable",
    message: "A verified SSLCommerz or Stripe integration is not configured. No payment was initiated.",
  });
});

router.post("/chatbot", chatbotRateLimit, async (req, res) => {
  if (!env.GEMINI_API_KEY) {
    return res.status(503).json({
      error: "Chatbot unavailable",
      message: "The Gemini integration is not configured.",
    });
  }
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > 1000) {
    return res.status(400).json({ error: "Validation Error", message: "Enter a message of at most 1000 characters." });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "You are a blood donation information assistant for Lifeline. Answer only about donation eligibility, preparation, the donation process, and aftercare. Keep advice general and state that personal decisions require a qualified healthcare professional. Never claim to diagnose or guarantee eligibility.",
            }],
          },
          contents: [{ role: "user", parts: [{ text: message }] }],
        }),
      },
    );
    if (!response.ok) {
      return res.status(502).json({ error: "Chatbot Error", message: "The chatbot provider could not process the request." });
    }
    const payload = await response.json();
    const reply = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text).filter(Boolean).join("\n");
    if (!reply) {
      return res.status(502).json({ error: "Chatbot Error", message: "The chatbot provider returned no usable response." });
    }
    return res.json({ reply });
  } catch (error) {
    const message = error?.name === "AbortError"
      ? "The chatbot provider timed out."
      : "The chatbot provider could not be reached.";
    return res.status(502).json({ error: "Chatbot Error", message });
  } finally {
    clearTimeout(timeout);
  }
});

export default router;
