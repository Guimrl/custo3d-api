import type { Express } from "express";
import { authenticate } from "../middlewares/authenticate";
import auth from "./authRoutes";
import settings from "./settingsRoutes";
import spools from "./spoolRoutes";
import uploads from "./uploadRoutes";
import equipment from "./equipmentRoutes";
import supplies from "./supplyRoutes";
import prints from "./printRoutes";
import summary from "./summaryRoutes";
import brands from "./brandRoutes";
import products from "./productRoutes";
import stock from "./stockRoutes";
import sales from "./saleRoutes";
import reports from "./reportRoutes";
import partners from "./partnerRoutes";
import displays from "./displayRoutes";
import filamentTypes from "./filamentTypeRoutes";

const routes = (app: Express) => {
  app.route("/").get((_req, res) => {
    res.status(200).send({ title: "Custo 3D API" });
  });
  app.use(auth);

  app.use(authenticate);
  app.use(
    settings,
    spools,
    supplies,
    equipment,
    uploads,
    prints,
    summary,
    brands,
    products,
    stock,
    sales,
    reports,
    partners,
    displays,
    filamentTypes,
  );

  app.use((req, res) => {
    res
      .status(404)
      .json({ message: `Rota não encontrada: ${req.method} ${req.path}` });
  });
};

export default routes;
