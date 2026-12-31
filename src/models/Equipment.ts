import mongoose from "mongoose";
import type { Equipment as EquipmentType } from "../types/index";
import { numberField, photoUrl, schemaOptions } from "./utils";

const equipmentSchema = new mongoose.Schema<EquipmentType>(
  {
    type: { type: String, enum: ["printer", "dryer", "plate", "nozzle"], required: true },
    name: { type: String, required: true, trim: true },
    brand: { type: String, trim: true },
    price: numberField(), // valor pago
    lifespanHours: numberField({ default: 5000 }), // vida útil estimada (h de uso)
    powerWatts: numberField({ default: 150 }), // consumo médio (W)
    maintenancePerHour: numberField(), // R$/h de manutenção (só impressoras)
    energyPct: numberField({ default: 100 }), // só placas: consumo da impressora com ela (%)
    finish: { type: String, trim: true }, // só placas: acabamento (estrelas, fibra de carbono…)
    printerId: { type: mongoose.Schema.Types.ObjectId, ref: "equipment", default: null }, // só placas: impressora em que serve (vazio = todas)
    nozzleMaterial: { type: String, trim: true }, // só bicos: aço inoxidável, endurecido…
    nozzleSize: { type: Number, min: 0 }, // só bicos: diâmetro em mm
    nozzleFit: { type: String, trim: true }, // só bicos: impressora em que encaixa
    isDefault: { type: Boolean, default: false }, // só placas e bicos: vem escolhido ao calcular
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
