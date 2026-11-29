import express from "express";
import DisplayController from "../controllers/DisplayController";

const router = express.Router();

router
  .get("/displays", DisplayController.findAll)
  .get("/displays/:id/history", DisplayController.history)
  .post("/displays", DisplayController.post)
  .put("/displays/:id", DisplayController.put)
  .delete("/displays/:id", DisplayController.delete)
  .post("/displays/:id/stock", DisplayController.stock)
  .post("/displays/:id/transfer", DisplayController.transfer)
  .post("/displays/:id/assign", DisplayController.assign)
  .post("/displays/:id/counts", DisplayController.count);

export default router;
