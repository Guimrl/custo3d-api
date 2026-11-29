import { test } from "node:test";
import assert from "node:assert/strict";
import { monthRange, priceSale, prorate } from "../src/services/sales";

test("rateio em centavos: o último item absorve a diferença", () => {
  assert.deepEqual(prorate([40, 25], 5), [3.08, 1.92]);
  assert.deepEqual(prorate([1, 1, 1], 10), [3.33, 3.33, 3.34]);
  assert.deepEqual(prorate([10, 20], 0), [0, 0]);
});

test("cenário 5: 2 Normal a R$ 20 + 1 Shiny a R$ 25, desconto de R$ 5", () => {
  const sale = priceSale(
    [
      { quantity: 2, unitPrice: 20, unitCost: 5 },
      { quantity: 1, unitPrice: 25, unitCost: 5 },
    ],
    5,
    [],
  );

  assert.equal(sale.subtotal, 65);
  assert.equal(sale.total, 60);
  assert.deepEqual(sale.items.map((item) => item.discount), [3.08, 1.92]);
  assert.equal(sale.cost, 15);
  assert.equal(sale.profit, 45);
  assert.equal(sale.pieces, 3);
  // O lucro dos itens soma o lucro da venda.
  assert.equal(sale.items[0].profit + sale.items[1].profit, 45);
});

test("taxa da maquininha é rateada e sai do lucro", () => {
  const sale = priceSale([{ quantity: 1, unitPrice: 20, unitCost: 5 }], 0, [{ name: "Maquininha", amount: 1 }]);

  assert.equal(sale.received, 19);
  assert.equal(sale.items[0].fee, 1);
  assert.equal(sale.profit, 14);
});

test("venda inválida é recusada", () => {
  assert.throws(() => priceSale([], 0, []), /pelo menos um item/);
  assert.throws(() => priceSale([{ quantity: 1.5, unitPrice: 20, unitCost: 5 }], 0, []), /inteiro/);
  assert.throws(() => priceSale([{ quantity: 1, unitPrice: 20, unitCost: 5 }], 25, []), /desconto/);
  assert.throws(() => priceSale([{ quantity: 1, unitPrice: 20, unitCost: 5 }], 0, [{ name: "x", amount: 30 }]), /taxas/);
});

test("mês da venda em UTC, como as datas só-dia", () => {
  const range = monthRange("2026-12");
  assert.equal(range?.start.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(range?.end.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(monthRange("2026-13"), null);
  assert.equal(monthRange("novembro"), null);
});
