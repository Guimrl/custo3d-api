import express from "express";
import ReportController from "../controllers/ReportController";

const router = express.Router();

router.get("/reports", ReportController.find);

export default router;
