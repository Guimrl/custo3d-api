import express from "express";
import FilamentTypeController from "../controllers/FilamentTypeController";

const router = express.Router();

router
  .get("/filament-types", FilamentTypeController.findAll)
  .post("/filament-types", FilamentTypeController.post)
  .put("/filament-types/:id", FilamentTypeController.update)
  .delete("/filament-types/:id", FilamentTypeController.delete);

export default router;
