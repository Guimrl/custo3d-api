/**
 * Relatórios: tudo lido dos valores gravados nas vendas, impressões e
 * movimentos, nunca recalculado do cadastro. Funções puras, para testar.
 */
import lodash from "lodash";
import { round2 } from "./calc";

const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-09" até "2026-11" → ["2026-09", "2026-10", "2026-11"] (no máximo 36 meses). */
export const monthsBetween = (from: string, to: string): string[] => {
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  const months: string[] = [];
  let year = fromYear;
  let month = fromMonth;
  while ((year < toYear || (year === toYear && month <= toMonth)) && months.length < 36) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  return months;
};

/** "2026-11" de uma data só-dia (UTC). */
export const monthOf = (date: Date) => date.toISOString().slice(0, 7);

export interface ReportSale {
  date: Date;
  total: number;
  profit: number;
  pieces: number;
  items: {
    productId: unknown;
    variantId: unknown;
    productName: string;
    variantName: string;
    quantity: number;
    revenue: number;
    profit: number;
    unitCost: number;
  }[];
}

export interface ReportOrder {
  soldAt: Date;
  revenue: number;
  cost: number;
  pieces: number;
}

/** Peças, faturamento e lucro de cada cor vendida, da que mais vendeu para a que menos. */
export const bestSellers = (sales: ReportSale[]) => {
  const items = sales.flatMap((sale) => sale.items);
  const groups = lodash.groupBy(items, (item) => String(item.variantId));

  return lodash.orderBy(
    Object.values(groups).map((group) => {
      const revenue = round2(lodash.sumBy(group, "revenue"));
      const profit = round2(lodash.sumBy(group, "profit"));
      const last = group[group.length - 1];

      return {
        productId: String(last.productId),
        variantId: String(last.variantId),
        productName: last.productName,
        variantName: last.variantName,
        pieces: lodash.sumBy(group, "quantity"),
        revenue,
        profit,
        /** Lucro ÷ faturamento, em %. */
        marginPct: revenue > 0 ? round2((profit / revenue) * 100) : 0,
      };
    }),
    ["pieces", "revenue"],
    ["desc", "desc"],
  );
};

/** Vitrine e encomendas de cada mês do período. */
export const monthlySeries = (months: string[], sales: ReportSale[], orders: ReportOrder[]) => {
  const salesByMonth = lodash.groupBy(sales, (sale) => monthOf(sale.date));
  const ordersByMonth = lodash.groupBy(orders, (order) => monthOf(order.soldAt));

  return months.map((month) => {
    const monthSales = salesByMonth[month] ?? [];
    const monthOrders = ordersByMonth[month] ?? [];
    const ordersRevenue = round2(lodash.sumBy(monthOrders, "revenue"));
    const ordersProfit = round2(ordersRevenue - lodash.sumBy(monthOrders, "cost"));
    const salesRevenue = round2(lodash.sumBy(monthSales, "total"));
    const salesProfit = round2(lodash.sumBy(monthSales, "profit"));

    return {
      month,
      salesRevenue,
      salesProfit,
      salesPieces: lodash.sumBy(monthSales, "pieces"),
      ordersRevenue,
      ordersProfit,
      ordersPieces: lodash.sumBy(monthOrders, "pieces"),
      revenue: round2(salesRevenue + ordersRevenue),
      profit: round2(salesProfit + ordersProfit),
    };
  });
};

export interface StalledInput {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  /** Peças em todos os locais. */
  pieces: number;
  unitCost: number;
  lastSaleAt?: Date | null;
  /** Última entrada (produção ou ajuste), para cor que nunca vendeu. */
  lastEntryAt?: Date | null;
}

/**
 * Cores com estoque e sem venda há `days` dias ou mais. Nunca vendida conta
 * desde a última entrada no estoque. Mais dinheiro parado primeiro.
 */
export const stalledVariants = (rows: StalledInput[], days: number, now = new Date()) =>
  lodash.orderBy(
    rows
      .filter((row) => row.pieces > 0)
      .map((row) => {
        const since = row.lastSaleAt ?? row.lastEntryAt ?? null;

        return {
          ...row,
          neverSold: !row.lastSaleAt,
          daysStill: since ? Math.floor((now.getTime() - since.getTime()) / DAY_MS) : null,
          value: round2(row.pieces * row.unitCost),
        };
      })
      .filter((row) => row.daysStill === null || row.daysStill >= days),
    ["value", "daysStill"],
    ["desc", "desc"],
  );
