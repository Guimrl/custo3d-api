import type { Request, Response } from "express";
import lodash from "lodash";
import locations from "../models/Location";
import prints from "../models/Print";
import products from "../models/Product";
import sales from "../models/Sale";
import stockMovements from "../models/StockMovement";
import { round2 } from "../services/calc";
import { averageCosts, listBalances } from "../services/inventory";
import { comboSales } from "../services/combos";
import { bestSellers, monthlySeries, monthsBetween, stalledVariants } from "../services/reports";
import { monthRange } from "../services/sales";
import { BadRequestError, handleError } from "../utils/handleError";

interface IReportController {
  find(req: Request, res: Response): Promise<void>;
}

const DEFAULT_STALLED_DAYS = 60;

class ReportController implements IReportController {
  /**
   * Relatórios do período `?from=2026-09&to=2026-11` (meses inteiros):
   * mais vendidos, mês a mês e perdas. Produtos parados (`?stalledDays=60`) e
   * valor parado por local são o estoque de hoje.
   */
  find = async (req: Request, res: Response): Promise<void> => {
    try {
      const fromRange = monthRange(req.query.from);
      const toRange = monthRange(req.query.to);
      if (!fromRange || !toRange || fromRange.start > toRange.start) {
        throw new BadRequestError("Período inválido: informe from e to no formato AAAA-MM, com from antes de to.");
      }
      const period = { $gte: fromRange.start, $lt: toRange.end };
      const stalledDays = Math.max(Number(req.query.stalledDays) || DEFAULT_STALLED_DAYS, 1);

      const [periodSales, soldPrints, outgoing, balances, costs, locationList, productList, lastSales, lastEntries] = await Promise.all([
        sales.find({ date: period, status: "registered" }),
        // Encomendas: impressões vendidas que não viraram estoque da Vitrine.
        prints.find({ soldAt: period, productId: null }),
        // Saídas que não foram venda: perda e ajuste de saída.
        stockMovements.find({
          date: period,
          type: { $in: ["loss", "adjustment"] },
          fromLocationId: { $ne: null },
          toLocationId: null,
          reversalOf: null,
        }).sort({ date: -1 }),
        listBalances(),
        averageCosts(),
        locations.find(),
        products.find(),
        sales.aggregate<{ _id: unknown; date: Date }>([
          { $match: { status: "registered" } },
          { $unwind: "$items" },
          { $group: { _id: "$items.variantId", date: { $max: "$date" } } },
        ]),
        stockMovements.aggregate<{ _id: unknown; date: Date }>([
          { $match: { toLocationId: { $ne: null }, reversalOf: null } },
          { $group: { _id: "$variantId", date: { $max: "$date" } } },
        ]),
      ]);

      // Perda estornada não conta.
      const reversed = new Set(
        (await stockMovements.find({ reversalOf: { $in: outgoing.map((movement) => movement._id) } }, { reversalOf: 1 }))
          .map((movement) => String(movement.reversalOf)),
      );
      const losses = outgoing
        .filter((movement) => !reversed.has(String(movement._id)))
        .map((movement) => ({
          id: String(movement._id),
          date: movement.date,
          type: movement.type,
          productName: movement.productName,
          variantName: movement.variantName,
          quantity: movement.quantity,
          value: round2(movement.quantity * movement.unitCost),
          reason: movement.reason ?? "",
          userName: movement.userName ?? "",
        }));

      const orders = soldPrints.map((print) => ({
        soldAt: print.soldAt as Date,
        revenue: round2(print.salePrice * (print.quantity || 1)),
        cost: print.result?.totalCost || 0,
        pieces: print.quantity || 1,
      }));

      // Estoque de hoje por cor e por local.
      const costOf = (variantId: unknown, fallback: number) => costs.get(String(variantId)) ?? fallback;
      const variantInfo = new Map(
        productList.flatMap((product) =>
          product.variants.map((variant) => [
            String((variant as { _id?: unknown })._id),
            { productId: String(product._id), productName: product.name, variantName: variant.name, unitCost: product.unitCost ?? 0 },
          ]),
        ),
      );
      const piecesByVariant = lodash.mapValues(lodash.groupBy(balances, (row) => String(row.variantId)), (rows) => lodash.sumBy(rows, "quantity"));
      const lastSaleOf = new Map(lastSales.map((row) => [String(row._id), row.date]));
      const lastEntryOf = new Map(lastEntries.map((row) => [String(row._id), row.date]));
      const stalled = stalledVariants(
        Object.entries(piecesByVariant).map(([variantId, pieces]) => {
          const info = variantInfo.get(variantId);

          return {
            productId: info?.productId ?? "",
            variantId,
            productName: info?.productName ?? "Produto removido",
            variantName: info?.variantName ?? "",
            pieces,
            unitCost: costOf(variantId, info?.unitCost ?? 0),
            lastSaleAt: lastSaleOf.get(variantId) ?? null,
            lastEntryAt: lastEntryOf.get(variantId) ?? null,
          };
        }),
        stalledDays,
      );
      const byLocation = lodash.orderBy(
        Object.entries(lodash.groupBy(balances, (row) => String(row.locationId))).map(([locationId, rows]) => {
          const location = locationList.find((item) => String(item._id) === locationId);

          return {
            locationId,
            name: location?.name ?? "Local removido",
            type: location?.type ?? "",
            pieces: lodash.sumBy(rows, "quantity"),
            value: round2(lodash.sumBy(rows, (row) => row.quantity * costOf(row.variantId, variantInfo.get(String(row.variantId))?.unitCost ?? 0))),
          };
        }),
        ["value"],
        ["desc"],
      );

      res.status(200).json({
        from: String(req.query.from),
        to: String(req.query.to),
        stalledDays,
        bestSellers: bestSellers(periodSales),
        combos: comboSales(periodSales),
        monthly: monthlySeries(monthsBetween(String(req.query.from), String(req.query.to)), periodSales, orders),
        losses,
        lossesValue: round2(lodash.sumBy(losses, "value")),
        stalled,
        stockByLocation: byLocation,
      });
    } catch (error) {
      handleError(res, error, "Erro ao montar os relatórios");
    }
  };
}

export default new ReportController();
