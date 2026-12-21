import { Router } from "express";
import healthRouter from "./health.routes.js";
import featureRouter from "./feature.routes.js";

const router = Router();

router.get("/", (req, res) => {
  res.json({
    name: "Blood Donation API",
    version: "1.0.0",
    health: "/api/health",
  });
});

router.use("/health", healthRouter);
router.use("/", featureRouter);

export default router;



// asdfa