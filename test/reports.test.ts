import { test } from "node:test";
import assert from "node:assert/strict";
import { bestSellers, monthlySeries, monthsBetween, stalledVariants } from "../src/services/reports";

const item = (variantId: string, variantName: string, quantity: number, revenue: number, profit: number) => ({
  productId: "p1",
  variantId,
  productName: "Pikachu",
  variantName,
  quantity,
  revenue,
  profit,
  unitCost: 5,
});

test("meses do período, virando o ano", () => {
  assert.deepEqual(monthsBetween("2026-11", "2027-02"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(monthsBetween("2026-11", "2026-10"), []);
});

test("mais vendidos somam as cores entre vendas", () => {
  const sales = [
    { date: new Date("2026-11-02"), total: 60, profit: 45, pieces: 3, items: [item("n", "Normal", 2, 36.92, 26.92), item("s", "Shiny", 1, 23.08, 18.08)] },
    { date: new Date("2026-11-10"), total: 20, profit: 15, pieces: 1, items: [item("s", "Shiny", 1, 20, 15)] },
  ];
  const ranking = bestSellers(sales);

  assert.deepEqual(ranking.map((row) => [row.variantName, row.pieces, row.revenue, row.profit]), [
    ["Shiny", 2, 43.08, 33.08],
    ["Normal", 2, 36.92, 26.92],
  ]);
  assert.equal(ranking[0].marginPct, 76.79);
});

test("mês a mês junta Vitrine e encomendas", () => {
  const series = monthlySeries(
    ["2026-10", "2026-11"],
    [{ date: new Date("2026-11-02T00:00:00Z"), total: 60, profit: 45, pieces: 3, items: [] }],
    [{ soldAt: new Date("2026-11-20T00:00:00Z"), revenue: 30, cost: 10, pieces: 2 }],
  );

  assert.equal(series[0].revenue, 0);
  assert.deepEqual(
    { revenue: series[1].revenue, profit: series[1].profit, salesPieces: series[1].salesPieces, ordersPieces: series[1].ordersPieces },
    { revenue: 90, profit: 65, salesPieces: 3, ordersPieces: 2 },
  );
});

test("parados: com estoque e sem venda há N dias; nunca vendida conta da última entrada", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  const base = { productId: "p1", productName: "Pikachu", unitCost: 5 };
  const rows = stalledVariants(
    [
      { ...base, variantId: "a", variantName: "Vendeu ontem", pieces: 4, lastSaleAt: new Date("2026-11-29T00:00:00Z") },
      { ...base, variantId: "b", variantName: "Parada", pieces: 10, lastSaleAt: new Date("2026-08-01T00:00:00Z") },
      { ...base, variantId: "c", variantName: "Nunca vendeu", pieces: 2, lastEntryAt: new Date("2026-09-01T00:00:00Z") },
      { ...base, variantId: "d", variantName: "Sem estoque", pieces: 0, lastSaleAt: new Date("2026-01-01T00:00:00Z") },
    ],
    60,
    now,
  );

  assert.deepEqual(rows.map((row) => [row.variantName, row.daysStill, row.value, row.neverSold]), [
    ["Parada", 121, 50, false],
    ["Nunca vendeu", 90, 10, true],
  ]);
});
