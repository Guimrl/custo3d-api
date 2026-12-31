import mongoose from "mongoose";
import type { FilamentType as FilamentTypeType } from "../types/index";
import { numberField, schemaOptions } from "./utils";

/**
 * Tipos de filamento (PLA, PETG, ABS…): quanto a impressora consome com cada
 * um, em % do consumo cadastrado nela, e as temperaturas típicas. O carretel
 * pode trocar o consumo e as temperaturas só para ele.
 */
const filamentTypeSchema = new mongoose.Schema<FilamentTypeType>(
  {
    name: { type: String, required: true, trim: true },
    energyPct: numberField({ default: 100 }),
    nozzleTemp: { type: Number, default: null, min: 0 },
    bedTemp: { type: Number, default: null, min: 0 },
    notes: { type: String },
  },
  schemaOptions,
);

// "pla" e "PLA" são o mesmo tipo.
filamentTypeSchema.index({ name: 1 }, { unique: true, collation: { locale: "pt", strength: 2 } });

const filamentTypes = mongoose.model("filamentTypes", filamentTypeSchema, "filamentTypes");

/** Tipos que já vêm cadastrados (estimativas; ajuste com uma tomada medidora). */
export const DEFAULT_FILAMENT_TYPES: FilamentTypeType[] = [
  { name: "PLA", energyPct: 100, nozzleTemp: 210, bedTemp: 60 },
  { name: "PETG", energyPct: 120, nozzleTemp: 240, bedTemp: 80 },
  { name: "ABS", energyPct: 140, nozzleTemp: 250, bedTemp: 100 },
  { name: "ASA", energyPct: 140, nozzleTemp: 250, bedTemp: 100 },
  { name: "TPU", energyPct: 100, nozzleTemp: 225, bedTemp: 50 },
];

/** Na primeira vez, cria os tipos padrão. */
export const ensureFilamentTypes = async () => {
  if (!(await filamentTypes.estimatedDocumentCount())) {
    await filamentTypes.insertMany(DEFAULT_FILAMENT_TYPES, { ordered: false }).catch(() => undefined);
  }
};

export default filamentTypes;
