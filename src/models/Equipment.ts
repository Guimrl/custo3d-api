import mongoose from "mongoose";
import type { Equipment as EquipmentType } from "../types/index";
import { numberField, photoUrl, schemaOptions } from "./utils";

const equipmentSchema = new mongoose.Schema<EquipmentType>(
  {
    type: { type: String, enum: ["printer", "dryer", "plate"], required: true },
    name: { type: String, required: true, trim: true },
    brand: { type: String, trim: true },
    price: numberField(), // valor pago
    lifespanHours: numberField({ default: 5000 }), // vida útil estimada (h de uso)
    powerWatts: numberField({ default: 150 }), // consumo médio (W)
    maintenancePerHour: numberField(), // R$/h de manutenção (só impressoras)
    energyPct: numberField({ default: 100 }), // só placas: consumo da impressora com ela (%)
    finish: { type: String, trim: true }, // só placas: acabamento (estrelas, fibra de carbono…)
    isDefault: { type: Boolean, default: false }, // só placas: vem escolhida ao calcular
    paidOff: { type: Boolean, default: false }, // marcação manual: já se pagou
    paidOffAt: { type: Date, default: null },
    hoursBeforeApp: numberField(), // horas de uso antes de registrar no app
    active: { type: Boolean, default: true },
    purchaseDate: { type: Date }, // data da compra
    photoUrl,
    notes: { type: String },
  },
  schemaOptions,
);

const equipment = mongoose.model("equipment", equipmentSchema, "equipment");

export default equipment;
