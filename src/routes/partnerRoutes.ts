import express from "express";
import PartnerController from "../controllers/PartnerController";

const router = express.Router();

router
  .get("/partners", PartnerController.findAll)
  .post("/partners", PartnerController.post)
  .put("/partners/:id", PartnerController.put)
  .delete("/partners/:id", PartnerController.delete);

export default router;
