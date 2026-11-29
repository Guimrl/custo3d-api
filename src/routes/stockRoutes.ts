import express from "express";
import StockController from "../controllers/StockController";

const router = express.Router();

router
  .get("/locations", StockController.locations)
  .get("/stock", StockController.balances)
  .get("/stock/movements", StockController.movements)
  .post("/stock/adjustments", StockController.adjust)
  .post("/stock/movements/:id/reverse", StockController.reverse);

export default router;
