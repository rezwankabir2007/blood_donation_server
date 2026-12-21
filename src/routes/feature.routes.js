import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { database } from "../config/database.js";
import { env } from "../config/env.js";
import { requireAuth, requireRole, requireUnblocked } from "../middleware/require-auth.js";

const router = Router();
const requests = () => database.collection("donationRequests");
const users = () => database.collection("user");

const requestSchema = z.object({
  recipientName: z.string().trim().min(2).max(100),
  bloodGroup: z.enum(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]),
  hospital: z.string().trim().min(2).max(160),
  district: z.string().trim().min(2).max(100),
  upazila: z.string().trim().min(2).max(100),
  donationDate: z.string().min(1),
  details: z.string().trim().max(1000).optional().default(""),
});

function serialize(document) {
  if (!document) return document;
  return {
    ...document,
    id: document._id?.toString(),
    _id: document._id?.toString(),
  };
}

function validObjectId(id) {
  return ObjectId.isValid(id);
}

router.get("/donation-requests", async (req, res, next) => {
  try {
    const status = req.query.status;
    const bloodGroup = req.query.bloodGroup;
    const district = req.query.district;
    const upazila = req.query.upazila;
    const filter = {};
    if (status) filter.status = status;
    if (bloodGroup) filter.bloodGroup = bloodGroup;
    if (district) filter.district = district;
    if (upazila) filter.upazila = upazila;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const rows = await requests().find(filter).sort({ createdAt: -1 }).limit(limit).toArray();
    res.json({ requests: rows.map(serialize) });
  } catch (error) {
    next(error);
  }
});

router.get("/donation-requests/my", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const rows = await requests()
      .find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    res.json({ requests: rows.map(serialize) });
  } catch (error) {
    next(error);
  }
});

router.post("/donation-requests", requireAuth, requireRole("donor"), requireUnblocked, async (req, res, next) => {
  try {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Validation Error",
        message: parsed.error.issues[0]?.message || "Invalid donation request.",
      });
    }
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
    res.status(201).json({ request: serialize({ ...document, _id: result.insertedId }) });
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
    if (!validObjectId(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const document = await requests().findOne({ _id: new ObjectId(req.params.id) });
    if (!document) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    res.json({ request: serialize(document) });
  } catch (error) {
    next(error);
  }
});

router.patch("/donation-requests/:id", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const _id = new ObjectId(req.params.id);
    const existing = await requests().findOne({ _id });
    if (!existing) {
      return res.status(404).json({ error: "Not Found", message: "Donation request not found." });
    }
    const allowedOwner = req.user.role === "donor" && existing.userId === req.user.id;
    const allowedCoordinator = ["volunteer", "admin"].includes(req.user.role);
    if (!allowedOwner && !allowedCoordinator) {
      return res.status(403).json({ error: "Forbidden", message: "You cannot modify this request." });
    }
    const update = {};
    if (req.body.status && ["pending", "in-progress", "done", "cancelled"].includes(req.body.status)) {
      if (allowedCoordinator || req.user.role === "admin") update.status = req.body.status;
    }
    if (allowedOwner) {
      const parsed = requestSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Validation Error", message: "Invalid request update." });
      }
      Object.assign(update, parsed.data);
    }
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: "Validation Error", message: "No supported fields were provided." });
    }
    update.updatedAt = new Date();
    await requests().updateOne({ _id }, { $set: update });
    const document = await requests().findOne({ _id });
    res.json({ request: serialize(document) });
  } catch (error) {
    next(error);
  }
});

router.delete("/donation-requests/:id", requireAuth, requireRole("donor"), requireUnblocked, async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) {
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
    const filter = { role: "donor", isBlocked: { $ne: true } };
    if (req.query.bloodGroup) filter.bloodGroup = req.query.bloodGroup;
    if (req.query.district) filter.district = req.query.district;
    if (req.query.upazila) filter.upazila = req.query.upazila;
    const rows = await users().find(filter).limit(100).toArray();
    res.json({
      donors: rows.map((user) => ({
        id: user.id || user._id?.toString(),
        name: user.name,
        bloodGroup: user.bloodGroup,
        district: user.district,
        upazila: user.upazila,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/users", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const rows = await users().find({}).sort({ createdAt: -1 }).limit(500).toArray();
    res.json({
      users: rows.map((user) => ({
        id: user.id || user._id?.toString(),
        name: user.name,
        email: user.email,
        role: user.role || "donor",
        isBlocked: Boolean(user.isBlocked),
        bloodGroup: user.bloodGroup,
        district: user.district,
        upazila: user.upazila,
        createdAt: user.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/users/me", requireAuth, requireUnblocked, async (req, res, next) => {
  try {
    const allowed = {};
    for (const key of ["name", "bloodGroup", "district", "upazila", "image"]) {
      if (typeof req.body[key] === "string") allowed[key] = req.body[key].trim();
    }
    if (Object.keys(allowed).length === 0) {
      return res.status(400).json({ error: "Validation Error", message: "No supported profile fields were provided." });
    }
    await users().updateOne({ id: req.user.id }, { $set: allowed });
    res.json({ status: "updated", user: { ...req.user, ...allowed } });
  } catch (error) {
    next(error);
  }
});

router.patch("/users/:id", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const update = {};
    if (typeof req.body.isBlocked === "boolean") update.isBlocked = req.body.isBlocked;
    if (["donor", "volunteer", "admin"].includes(req.body.role)) update.role = req.body.role;
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: "Validation Error", message: "No supported user fields were provided." });
    }
    const result = await users().updateOne({ id: req.params.id }, { $set: update });
    if (!result.matchedCount) {
      return res.status(404).json({ error: "Not Found", message: "User not found." });
    }
    res.json({ status: "updated" });
  } catch (error) {
    next(error);
  }
});

router.get("/dashboard/stats", requireAuth, async (req, res, next) => {
  try {
    const [totalUsers, totalDonationRequests, pendingDonationRequests] = await Promise.all([
      users().countDocuments({}),
      requests().countDocuments({}),
      requests().countDocuments({ status: "pending" }),
    ]);
    const stats = {
      totalUsers,
      totalDonors: await users().countDocuments({ role: "donor", isBlocked: { $ne: true } }),
      totalDonationRequests,
      pendingDonationRequests,
      totalFunding: 0,
    };
    res.json({ stats });
  } catch (error) {
    next(error);
  }
});

router.get("/funding", requireAuth, async (req, res, next) => {
  res.json({ records: [], configured: Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD) });
});

router.post("/funding/initiate", requireAuth, async (req, res) => {
  res.status(503).json({
    error: "Payment integration unavailable",
    message: "A verified SSLCommerz or Stripe integration is not configured. No payment was initiated.",
  });

  router.post("/chatbot", async (req, res) => {
    if (!env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: "Chatbot unavailable",
        message: "The Gemini integration is not configured.",
      });
    }
    const message = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 1000) : "";
    if (!message) {
      return res.status(400).json({ error: "Validation Error", message: "Enter a message." });
    }
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
      const payload = await response.json();
      if (!response.ok) {
        return res.status(502).json({ error: "Chatbot Error", message: "Gemini could not process the request." });
      }
      const reply = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text).filter(Boolean).join("\n");
      if (!reply) {
        return res.status(502).json({ error: "Chatbot Error", message: "Gemini returned no usable response." });
      }
      res.json({ reply });
    } catch (error) {
      res.status(502).json({ error: "Chatbot Error", message: "The chatbot service could not be reached." });
    }
  });
});

export default router;
