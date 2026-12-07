import { test } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { cleanComponents, comboSales, splitComboAmount } from "../src/services/combos";

test("combo: o preço é dividido pelo preço avulso de cada item", () => {
  // Quadro R$ 50 + moldura R$ 20 = R$ 70 avulso; combo por R$ 60.
  assert.deepEqual(splitComboAmount([{ quantity: 1, listPrice: 50 }, { quantity: 1, listPrice: 20 }], 1, 60), [42.86, 17.14]);
  // Dois combos: R$ 120 no total.
  assert.deepEqual(splitComboAmount([{ quantity: 1, listPrice: 50 }, { quantity: 1, listPrice: 20 }], 2, 60), [85.71, 34.29]);
  // Sem preço avulso, divide pela quantidade de peças.
  assert.deepEqual(splitComboAmount([{ quantity: 2, listPrice: 0 }, { quantity: 1, listPrice: 0 }], 1, 30), [20, 10]);
});

test("combo: itens precisam de produto e quantidade inteira", () => {
  const id = new Types.ObjectId().toString();
  const [row] = cleanComponents([{ productId: id, quantity: 2 }]);

  assert.equal(row.quantity, 2);
  assert.equal(row.variantId, null);
  assert.throws(() => cleanComponents([]), /pelo menos um item/);
  assert.throws(() => cleanComponents([{ productId: id, quantity: 0 }]), /inteiro/);
  assert.throws(() => cleanComponents([{ productId: "x", quantity: 1 }]), /produto inválido/);
});

test("combos vendidos: cada combo conta uma vez, com a soma dos itens", () => {
  const combo = new Types.ObjectId();
  const item = (key: number, quantity: number, revenue: number, profit: number) => ({ comboId: combo, comboName: "Quadro + moldura", comboKey: key, comboQuantity: quantity, revenue, profit });
  const rows = comboSales([
    { _id: "v1", items: [item(0, 1, 42.86, 30), item(0, 1, 17.14, 10), { revenue: 8, profit: 5 }] },
    { _id: "v2", items: [item(0, 2, 85.71, 60), item(0, 2, 34.29, 20)] },
  ]);

  assert.deepEqual(rows.map((row) => [row.name, row.combos, row.revenue, row.profit]), [["Quadro + moldura", 3, 180, 120]]);
});
