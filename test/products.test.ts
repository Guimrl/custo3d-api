import { test } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import {
  cleanInitialStock,
  cleanStockTargets,
  stockDifference,
  cleanVariants,
  partnerConsignmentPrice,
  colorsFromFilaments,
  defaultConsignmentPrice,
} from "../src/services/products";

test("repasse padrão é 70% do preço (a loja fica com 30%)", () => {
  assert.equal(defaultConsignmentPrice(20), 14);
  assert.equal(defaultConsignmentPrice(15.71), 11);
  assert.equal(defaultConsignmentPrice(""), 0);
});

test("produto sem cor nasce com a cor Padrão", () => {
  const variants = cleanVariants([]);

  assert.equal(variants.length, 1);
  assert.equal(variants[0].name, "Padrão");
  assert.equal(cleanVariants([{ name: "  " }])[0].name, "Padrão");
});

test("cores mantêm o id e acertam o modo de desenho", () => {
  const id = new Types.ObjectId().toString();
  const [normal, shiny] = cleanVariants([
    { id, name: " Normal ", colors: ["#f5d000"], colorMode: "stripes" },
    { name: "Shiny", colors: ["#f5d000", "#e11d48"], colorMode: "solid" },
  ]);

  assert.equal(String(normal._id), id);
  assert.equal(normal.name, "Normal");
  assert.equal(normal.colorMode, "solid");
  assert.equal(shiny._id, undefined);
  assert.equal(shiny.colorMode, "stripes");
});

test("recusa duas cores com o mesmo nome", () => {
  assert.throws(
    () => cleanVariants([{ name: "Shiny" }, { name: "shiny" }]),
    /duas cores chamadas "Shiny"/,
  );
});

test("cores da impressão sem repetir", () => {
  assert.deepEqual(
    colorsFromFilaments([
      { colors: ["#FF0000", "#00ff00"] },
      { colorHex: "#ff0000" },
      {},
    ]),
    ["#FF0000", "#00ff00"],
  );
});

test("repasse no parceiro: preço menos a parte dele", () => {
  assert.equal(partnerConsignmentPrice(8, 30), 5.6);
  assert.equal(partnerConsignmentPrice(25, 40), 15);
  assert.equal(partnerConsignmentPrice(12, 0), 12);
  assert.equal(partnerConsignmentPrice(10, undefined), 7);
});

test("estoque inicial do cadastro: por nome da cor, sem zeros", () => {
  assert.deepEqual(cleanInitialStock([{ name: " Normal ", quantity: 5 }, { name: "Shiny", quantity: 0 }, { name: "", quantity: 3 }]), [{ name: "Normal", quantity: 5 }]);
  assert.deepEqual(cleanInitialStock(undefined), []);
  assert.throws(() => cleanInitialStock([{ name: "Normal", quantity: 1.5 }]), /inteiro/);
  assert.throws(() => cleanInitialStock([{ name: "Normal", quantity: -2 }]), /inteiro/);
});

test("quantidade no cadastro: zero vale, vazio não; a diferença vira entrada ou saída", () => {
  assert.deepEqual(cleanStockTargets([{ name: "Rosa", quantity: 4 }, { name: "Preto", quantity: 0 }, { name: "Azul", quantity: "" }]), [{ name: "Rosa", quantity: 4 }, { name: "Preto", quantity: 0 }]);
  assert.throws(() => cleanStockTargets([{ name: "Rosa", quantity: -1 }]), /inteiro/);
  assert.equal(stockDifference(0, 4), 4);
  assert.equal(stockDifference(6, 4), -2);
  assert.equal(stockDifference(4, 4), 0);
});
