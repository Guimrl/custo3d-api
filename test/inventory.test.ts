import { test } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import {
  cleanProducedUnits,
  productionUnitCost,
  validateMovement,
} from "../src/services/inventory";

const mainUnit = new Types.ObjectId();

test("custo por peça da produção: total do lote ÷ peças boas", () => {
  // Cenário 3: lote de R$ 60,00 que gerou 8 Normal e 4 Shiny.
  assert.equal(productionUnitCost(60, [{ quantity: 8 }, { quantity: 4 }]), 5);
  assert.equal(productionUnitCost(10, [{ quantity: 3 }]), 3.33);
  assert.equal(productionUnitCost(10, []), 0);
});

test("peças por cor: ignora vazias e ids inválidos, recusa fração", () => {
  const normal = new Types.ObjectId().toString();
  const units = cleanProducedUnits([
    { variantId: normal, quantity: "8" },
    { variantId: new Types.ObjectId().toString(), quantity: 0 },
    { variantId: "abc", quantity: 3 },
  ]);

  assert.equal(units.length, 1);
  assert.equal(String(units[0].variantId), normal);
  assert.equal(units[0].quantity, 8);
  assert.throws(() => cleanProducedUnits([{ variantId: normal, quantity: 1.5 }]), /número inteiro/);
});

test("movimento: quantidade inteira positiva e origem ou destino", () => {
  assert.doesNotThrow(() => validateMovement({ type: "production", quantity: 8, toLocationId: mainUnit }));
  assert.throws(() => validateMovement({ type: "production", quantity: 0, toLocationId: mainUnit }), /maior que zero/);
  assert.throws(() => validateMovement({ type: "production", quantity: 2.5, toLocationId: mainUnit }), /inteiro/);
  assert.throws(() => validateMovement({ type: "production", quantity: 1 }), /origem ou de destino/);
});

test("cenário 4: ajuste e perda exigem motivo", () => {
  assert.throws(() => validateMovement({ type: "adjustment", quantity: 1, fromLocationId: mainUnit }), /motivo/);
  assert.throws(() => validateMovement({ type: "loss", quantity: 1, fromLocationId: mainUnit, reason: "  " }), /motivo/);
  assert.doesNotThrow(() => validateMovement({ type: "adjustment", quantity: 1, fromLocationId: mainUnit, reason: "Contagem semanal" }));
});
