import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanMoveRows, countLines, needsCountBeforeMove, soldPieces } from "../src/services/displays";

const stock = [
  { productId: "p1", variantId: "n", productName: "Chaveiro Pikachu", variantName: "Normal", quantity: 5 },
  { productId: "p1", variantId: "s", productName: "Chaveiro Pikachu", variantName: "Shiny", quantity: 3 },
];
const price = () => 15;

test("contagem: o que faltou vira vendido, com o preço do produto ou o informado", () => {
  const lines = countLines(stock, [{ variantId: "n", remaining: 2 }, { variantId: "s", remaining: 2, unitPrice: 20 }], price);

  assert.deepEqual(lines.map((line) => [line.line.variantName, line.expected, line.remaining, line.sold, line.unitPrice]), [
    ["Normal", 5, 2, 3, 15],
    ["Shiny", 3, 2, 1, 20],
  ]);
  assert.equal(soldPieces(lines), 4);
});

test("contagem: toda cor precisa ser contada e não pode sobrar mais do que havia", () => {
  assert.throws(() => countLines(stock, [{ variantId: "n", remaining: 2 }], price), /Shiny sobraram/);
  assert.throws(() => countLines(stock, [{ variantId: "n", remaining: "" }, { variantId: "s", remaining: 0 }], price), /Normal sobraram/);
  assert.throws(() => countLines(stock, [{ variantId: "n", remaining: 6 }, { variantId: "s", remaining: 0 }], price), /tinha 5/);
  assert.throws(() => countLines(stock, [{ variantId: "n", remaining: 1.5 }, { variantId: "s", remaining: 0 }], price), /inteiro/);
});

test("mudar de parceiro: com peças, exige contagem das últimas 24 h", () => {
  const now = new Date("2026-11-29T18:00:00Z");

  assert.equal(needsCountBeforeMove(0, null, now), false);
  assert.equal(needsCountBeforeMove(4, null, now), true);
  assert.equal(needsCountBeforeMove(4, new Date("2026-11-29T09:00:00Z"), now), false);
  assert.equal(needsCountBeforeMove(4, new Date("2026-11-27T09:00:00Z"), now), true);
});

test("linhas de movimento: junta a mesma cor e recusa quantidade inválida", () => {
  assert.deepEqual(
    cleanMoveRows([
      { productId: "p1", variantId: "n", quantity: 2 },
      { productId: "p1", variantId: "n", quantity: 3 },
      { productId: "p1", variantId: "s", quantity: 0 },
    ]),
    [{ productId: "p1", variantId: "n", quantity: 5 }],
  );
  assert.throws(() => cleanMoveRows([{ productId: "p1", variantId: "n", quantity: -1 }]), /inteiro/);
});

test("contagem no parceiro: o repasse sai do preço que ele cobrou", () => {
  const lines = countLines(stock, [{ variantId: "n", remaining: 4, unitPrice: 15 }, { variantId: "s", remaining: 3 }], price, 70);

  assert.deepEqual([lines[0].sold, lines[0].shelfPrice, lines[0].unitPrice], [1, 15, 10.5]);
  assert.deepEqual([lines[1].sold, lines[1].shelfPrice, lines[1].unitPrice], [0, 15, 10.5]);
});
