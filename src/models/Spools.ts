import mongoose from "mongoose";
import type { Spool as SpoolType } from "../types/index";
import { hexColor, photoUrl, numberField, schemaOptions } from "./utils";

const spoolSchema = new mongoose.Schema<SpoolType>(
  {
    material: { type: String, default: "PLA", trim: true },
    materialType: { type: String, trim: true }, // tipo dentro da marca: Lite, Silk, Rainbow…
    brand: { type: String, trim: true }, // nome da marca (texto, usado em filtros e rótulos)
    brandId: { type: mongoose.Schema.Types.ObjectId, ref: "brands", default: null }, // cadastro da marca
    color: { type: String, required: true, trim: true }, // nome da cor
    colorHex: { type: String, default: "#cccccc" }, // primeira cor (compatibilidade)
    colors: { type: [hexColor], default: undefined }, // todas as cores
    colorMode: {
      type: String,
      enum: ["solid", "stripes", "gradient"],
      default: "solid",
    },
    photoUrl,
    diameter: { type: Number, default: 1.75 },
    weightGrams: numberField({ default: 1000 }), // peso líquido original (g)
    remainingGrams: numberField({ default: 1000 }), // quanto resta (g)
    emptySpoolGrams: numberField(), // tara: peso do carretel vazio (g)
    nozzleTemp: { type: Number, default: null, min: 0 }, // °C do bico usado neste carretel
    bedTemp: { type: Number, default: null, min: 0 }, // °C da mesa usada neste carretel
    energyPct: { type: Number, default: null, min: 0 }, // consumo (%); vazio = o do tipo de filamento
    pricePaid: numberField(), // quanto pagou pelo carretel (R$)
    purchaseDate: { type: Date },
    supplier: { type: String },
    archived: { type: Boolean, default: false }, // some das listas, mas não é apagado
    notes: { type: String },
  },
  schemaOptions,
);

const spools = mongoose.model("spools", spoolSchema);

export default spools;
