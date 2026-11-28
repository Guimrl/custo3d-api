import express from "express";
import ProductController from "../controllers/ProductController";

const router = express.Router();

router
  .get("/products", ProductController.findAll)
  .get("/products/:id", ProductController.findById)
  .post("/products", ProductController.post)
  .post("/products/from-print/:printId", ProductController.fromPrint)
  .put("/products/:id", ProductController.update)
  .delete("/products/:id", ProductController.delete);

export default router;
