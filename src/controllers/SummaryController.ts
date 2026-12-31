import type { Request, Response } from "express";
import lodash from "lodash";
import prints from "../models/Print";
import sales from "../models/Sale";
import { getSettings } from "../models/Settings";
import spools from "../models/Spools";
import supplies from "../models/Supply";
import { round2, spoolPricePerGram, supplyUnitCost } from "../services/calc";
import { averageCosts, listBalances } from "../services/inventory";
import { monthRange } from "../services/sales";
import { BadRequestError, handleError } from "../utils/handleError";

const LOW_SUPPLY_RATIO = 0.1;

interface ISummaryController {
  find(req: Request, res: Response): Promise<void>;
}

class SummaryController implements ISummaryController {
  /**
   * Resumo gerencial. `?month=2026-11` escolhe o mês das vendas (padrão: o
   * atual); estoque e insumos são sempre o que existe hoje.
   *
   * Vendido no mês = vendas da Vitrine (página Vendas, sem as canceladas) +
   * encomendas (impressões com data de venda e sem produto da Vitrine). A
   * impressão que virou estoque não conta como venda: as peças dela contam
   * quando forem vendidas, então nada é somado duas vezes.
   */
  find = async (req: Request, res: Response): Promise<void> => {
    try {
      const now = new Date();
      const month = req.query.month
        ? String(req.query.month)
        : `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      const range = monthRange(month);
      if (!range) {
        throw new BadRequestError("Mês inválido (use AAAA-MM).");
      }
      const inMonth = { $gte: range.start, $lt: range.end };

      const [settings, spoolList, supplyList, donePrints, soldPrints, monthSales, balances, costs] = await Promise.all([
        getSettings(),
        spools.find({ archived: { $ne: true } }),
        supplies.find({ archived: { $ne: true } }),
        prints.find({ status: "concluida" }),
        prints.find({ soldAt: inMonth, productId: null }),
        sales.find({ date: inMonth, status: "registered" }),
        listBalances(),
        averageCosts(),
      ]);

      const filamentGrams = lodash.sumBy(spoolList, "remainingGrams");
      const filamentValue = lodash.sumBy(
        spoolList,
        (spool) => spoolPricePerGram(spool) * spool.remainingGrams,
      );
      const suppliesValue = lodash.sumBy(
        supplyList,
        (supply) => supplyUnitCost(supply) * supply.quantityRemaining,
      );

      const ordersRevenue = round2(lodash.sumBy(soldPrints, (print) => print.salePrice * (print.quantity || 1)));
      const ordersCost = round2(lodash.sumBy(soldPrints, (print) => print.result?.totalCost || 0));
      const salesBlock = {
        count: monthSales.length,
        pieces: lodash.sumBy(monthSales, "pieces"),
        revenue: round2(lodash.sumBy(monthSales, "total")),
        fees: round2(lodash.sumBy(monthSales, "feeTotal")),
        cost: round2(lodash.sumBy(monthSales, "cost")),
        profit: round2(lodash.sumBy(monthSales, "profit")),
      };
      const ordersBlock = {
        count: soldPrints.length,
        pieces: lodash.sumBy(soldPrints, (print) => print.quantity || 1),
        revenue: ordersRevenue,
        cost: ordersCost,
        profit: round2(ordersRevenue - ordersCost),
      };

      const lowStockGrams = settings.lowStockGrams ?? 150;

      res.status(200).json({
        spoolCount: spoolList.length,
        filamentGrams: round2(filamentGrams),
        filamentValue: round2(filamentValue),
        suppliesValue: round2(suppliesValue),
        // Acabando = ainda tem algum filamento; o zerado já acabou.
        lowSpools: spoolList.filter(
          (spool) => spool.remainingGrams > 0 && spool.remainingGrams <= lowStockGrams,
        ),
        lowSupplies: supplyList.filter(
          (supply) =>
            supply.quantityPurchased > 0 &&
            supply.quantityRemaining / supply.quantityPurchased <=
              LOW_SUPPLY_RATIO,
        ),
        printsDone: donePrints.length,
        printHours: round2(
          lodash.sumBy(donePrints, (print) => print.printHours || 0),
        ),
        gramsUsed: round2(
          lodash.sumBy(donePrints, (print) => print.result?.filamentGrams || 0),
        ),
        month,
        sales: salesBlock,
        orders: ordersBlock,
        revenue: round2(salesBlock.revenue + ordersBlock.revenue),
        profit: round2(salesBlock.profit + ordersBlock.profit),
        piecesSold: salesBlock.pieces + ordersBlock.pieces,
        // Peças prontas em todos os locais, pelo custo médio de cada cor.
        readyStock: {
          pieces: lodash.sumBy(balances, "quantity"),
          value: round2(lodash.sumBy(balances, (row) => row.quantity * (costs.get(String(row.variantId)) ?? 0))),
        },
      });
    } catch (error) {
      handleError(res, error, "Erro ao montar o resumo");
    }
  };
}

export default new SummaryController();
