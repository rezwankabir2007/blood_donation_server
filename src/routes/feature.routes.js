import { Router } from "express";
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
import { createImgBBUploader } from "../services/image-upload.service.js";
import { createOpenAIChatProvider } from "../services/openai-chat-provider.js";
import {
  adminUserUpdateSchema,
  buildDonorFilter,
  buildRequestFilter,
  canCoordinateRequest,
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
  userListQuerySchema,
  volunteerAssignmentSchema,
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
      if (req.user.role === "volunteer") {
        filter.assignedVolunteerId = req.user.id;
      }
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
    if (req.user.role === "volunteer") {
      updateFilter.assignedVolunteerId = req.user.id;
    }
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
        totalFunding: null,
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

function chatbotAgeVerified(req) {
  const token = req.get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${CHATBOT_AGE_COOKIE}=`))
    ?.slice(CHATBOT_AGE_COOKIE.length + 1);
  return isAdultAccessTokenValid(token, env.BETTER_AUTH_SECRET);
}

router.get("/chatbot/status", (req, res) => {
  res.json({
    providerConfigured: Boolean(openAIProvider),
    ageVerified: Boolean(openAIProvider && chatbotAgeVerified(req)),
  });
});

router.post("/chatbot/age-verification", chatbotRateLimit, (req, res) => {
  if (!openAIProvider) {
    return res.status(503).json({
      error: "Live AI unavailable",
      message: "The live AI assistant is not configured.",
    });
  }
  const parsed = chatbotAgeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Validation Error",
      message: "Enter a valid date of birth and accept the OpenAI processing notice.",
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

  const token = createAdultAccessToken(env.BETTER_AUTH_SECRET);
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
      ? "The live AI provider rejected its configuration. Verify OPENAI_MODEL and the request settings."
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

  if (!openAIProvider || !chatbotAgeVerified(req)) {
    return res.json({
      ...answerDonationFaq(parsed.data.message),
      ...(openAIProvider ? { ageVerificationRequired: true } : {}),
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
    const stream = openAIProvider.stream({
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
      model: env.OPENAI_MODEL,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
    });
    res.write(`event: done\ndata: ${JSON.stringify({ mode: "openai" })}\n\n`);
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
