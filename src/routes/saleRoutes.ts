import express from "express";
import SaleController from "../controllers/SaleController";

const router = express.Router();

router
  .get("/sales", SaleController.findAll)
  .get("/sales/:id", SaleController.findById)
  .post("/sales", SaleController.post)
  .post("/sales/:id/cancel", SaleController.cancel);

export default router;
