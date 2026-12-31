import { test } from "node:test";
import assert from "node:assert/strict";
import { equipmentPayback, supplyPayback, type PaybackPrint } from "../src/services/payback";

const wear = (printerWear: number, plateWear = 0, dryerWear = 0) => ({
  breakdown: [
    { key: "printerWear" as const, value: printerWear },
    { key: "plateWear" as const, value: plateWear },
    { key: "dryerWear" as const, value: dryerWear },
  ],
});

const done: PaybackPrint[] = [
  // impressora R$ 1.000 / 1.000 h = R$ 1/h + manutenção R$ 0,50/h → 10 h = R$ 15
  { printerId: "p1", plateId: "pl1", dryerId: "d1", printHours: 10, dryHours: 4, result: wear(15, 2, 0.8),
    supplies: [{ supplyId: "s1", qty: 3, unitCost: 0.15 }] },
  { printerId: "p1", plateId: "pl1", printHours: 5, result: wear(7.5, 1),
    supplies: [{ supplyId: "s1", qty: 2, unitCost: 0.15 }, { supplyId: "s2", qty: 1, unitCost: 1 }] },
  { printerId: "outra", printHours: 50, result: wear(75) },
];

test("impressora: soma horas e desgaste sem a manutenção", () => {
  const payback = equipmentPayback(
    { _id: "p1", type: "printer", price: 1000, lifespanHours: 1000, maintenancePerHour: 0.5 },
    done,
  );
  assert.deepEqual(payback, { used: 15, recovered: 15, price: 1000, pct: 1.5, paidOff: false });
});

test("horas antes do app entram pela depreciação", () => {
  const payback = equipmentPayback(
    { _id: "p1", type: "printer", price: 1000, lifespanHours: 1000, maintenancePerHour: 0.5, hoursBeforeApp: 985 },
    done,
  );
  assert.equal(payback.used, 1000);
  assert.equal(payback.recovered, 1000);
  assert.equal(payback.paidOff, true);
});

test("placa e secadora usam o próprio desgaste", () => {
  const plate = equipmentPayback({ _id: "pl1", type: "plate", price: 3, lifespanHours: 15 }, done);
  assert.deepEqual(plate, { used: 15, recovered: 3, price: 3, pct: 100, paidOff: true });

  const dryer = equipmentPayback({ _id: "d1", type: "dryer", price: 200, lifespanHours: 1000 }, done);
  assert.equal(dryer.used, 4);
  assert.equal(dryer.recovered, 0.8);
});

test("equipamento sem valor nunca se paga sozinho", () => {
  assert.equal(equipmentPayback({ _id: "x", type: "printer", price: 0 }, done).paidOff, false);
});

test("material: quantidade usada e valor cobrado", () => {
  const payback = supplyPayback({ _id: "s1", pricePaid: 15 }, done);
  assert.deepEqual(payback, { used: 5, recovered: 0.75, price: 15, pct: 5, paidOff: false });
  assert.equal(supplyPayback({ _id: "s2", pricePaid: 1 }, done).paidOff, true);
});

test("bico: soma o desgaste exato, sem perder frações de centavo", () => {
  // R$ 40 / 1.000 h = R$ 0,04/h; 6 min = R$ 0,004, que no detalhamento vira R$ 0,00.
  const short: PaybackPrint = {
    nozzleId: "n1", printHours: 0.1,
    result: { breakdown: [{ key: "nozzleWear", value: 0 }], depreciation: { nozzle: 0.004 } },
  };
  const nozzle = equipmentPayback({ _id: "n1", type: "nozzle", price: 40, lifespanHours: 1000 }, Array(500).fill(short));
  assert.deepEqual(nozzle, { used: 50, recovered: 2, price: 40, pct: 5, paidOff: false });
});

test("impressora: o valor exato já vem sem manutenção", () => {
  const print: PaybackPrint = { printerId: "p9", printHours: 10, result: { ...wear(15), depreciation: { printer: 10 } } };
  assert.equal(equipmentPayback({ _id: "p9", type: "printer", price: 1000, lifespanHours: 1000, maintenancePerHour: 0.5 }, [print]).recovered, 10);
});
