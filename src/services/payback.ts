import lodash from "lodash";
import type { CostKey, EquipmentType, Payback } from "../types/index";
import { equipmentHourlyCost, round2 } from "./calc";

/**
 * "Se pagou" pelo desgaste cobrado nas peças.
 *
 * Cada impressão concluída guarda (congelado) quanto cobrou de desgaste de cada
 * equipamento. Somando esses valores dá para saber quanto do preço pago já
 * voltou. Pela conta da depreciação (preço ÷ vida útil × horas), um equipamento
 * só chega a 100% quando usa toda a vida útil estimada.
 */

const num = (value: unknown) => {
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : 0;
};

/** O mínimo de uma impressão que a conta usa. */
export interface PaybackPrint {
  printerId?: unknown;
  dryerId?: unknown;
  plateId?: unknown;
  nozzleId?: unknown;
  printHours?: number;
  dryHours?: number;
  supplies?: { supplyId?: unknown; qty?: number; unitCost?: number }[];
  result?: { breakdown?: { key: CostKey; value: number }[]; depreciation?: Partial<Record<EquipmentType, number>> } | null;
}

export interface PaybackEquipment {
  _id?: unknown;
  type: EquipmentType;
  price?: number;
  lifespanHours?: number;
  maintenancePerHour?: number | null;
  hoursBeforeApp?: number;
}

export interface PaybackSupply {
  _id?: unknown;
  pricePaid?: number;
}

const sameId = (left: unknown, right: unknown) => left != null && right != null && String(left) === String(right);

const breakdownValue = (print: PaybackPrint, key: CostKey) =>
  num(print.result?.breakdown?.find((line) => line.key === key)?.value);

const toPayback = (used: number, recovered: number, price: number): Payback => ({
  used: round2(used),
  recovered: round2(recovered),
  price: round2(price),
  pct: price > 0 ? round2((recovered / price) * 100) : 0,
  // Valor zerado não "se paga" sozinho: não há nada para recuperar.
  paidOff: price > 0 && round2(recovered) >= round2(price),
});

/** De onde sai, na impressão, o equipamento de cada tipo e o desgaste dele. */
const SOURCES = {
  printer: { id: "printerId", wear: "printerWear" },
  dryer: { id: "dryerId", wear: "dryerWear" },
  plate: { id: "plateId", wear: "plateWear" },
  nozzle: { id: "nozzleId", wear: "nozzleWear" },
} as const satisfies Record<EquipmentType, { id: keyof PaybackPrint; wear: CostKey }>;

/**
 * Uso e desgaste recuperado de um equipamento.
 *  - Impressora: "Desgaste da impressora" menos a parte de manutenção (que paga
 *    bicos e correias, não a impressora).
 *  - Placa e bico: o desgaste de cada um, nas horas de impressão.
 *  - Secadora: "Desgaste da secadora", nas horas de secagem.
 * Usa o valor exato gravado na impressão; as antigas só têm o detalhamento em centavos.
 * As horas de antes do app entram pela depreciação de hoje.
 */
export const equipmentPayback = (equipment: PaybackEquipment, prints: PaybackPrint[]): Payback => {
  const hourly = equipmentHourlyCost(equipment);
  const source = SOURCES[equipment.type];
  const used = prints.filter((print) => sameId(print[source.id], equipment._id));

  const hoursOf = (print: PaybackPrint) => num(equipment.type === "dryer" ? print.dryHours : print.printHours);
  const recoveredOf = (print: PaybackPrint) => {
    const exact = print.result?.depreciation?.[equipment.type];
    if (exact != null) {
      return num(exact);
    }
    const maintenance = equipment.type === "printer" ? hourly.maintenance * hoursOf(print) : 0;

    return Math.max(0, breakdownValue(print, source.wear) - maintenance);
  };

  const before = num(equipment.hoursBeforeApp);
  const hours = lodash.sumBy(used, hoursOf) + before;
  const recovered = lodash.sumBy(used, recoveredOf) + before * hourly.depreciation;

  return toPayback(hours, recovered, num(equipment.price));
};

/** Quanto de um material já foi usado nas impressões e quanto disso foi cobrado nas peças. */
export const supplyPayback = (supply: PaybackSupply, prints: PaybackPrint[]): Payback => {
  const lines = prints.flatMap((print) => (print.supplies || []).filter((line) => sameId(line.supplyId, supply._id)));

  return toPayback(
    lodash.sumBy(lines, (line) => num(line.qty)),
    lodash.sumBy(lines, (line) => num(line.qty) * num(line.unitCost)),
    num(supply.pricePaid),
  );
};
