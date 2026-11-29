import mongoose, { type Types } from "mongoose";
import type { LocationType } from "../types/index";
import { schemaOptions } from "./utils";

export interface LocationDb {
  name: string;
  type: LocationType;
  /** Parceiro dono do expositor (fase C). */
  partnerId?: Types.ObjectId | null;
}

/**
 * Onde as peças prontas estão: Casa, Em análise e, nas próximas fases, cada
 * expositor e cada marketplace.
 */
const locationSchema = new mongoose.Schema<LocationDb>(
  {
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ["home", "review", "consignment", "marketplace"],
      required: true,
    },
    partnerId: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  schemaOptions,
);

// Casa e Em análise existem uma vez só.
locationSchema.index(
  { type: 1 },
  { unique: true, partialFilterExpression: { type: { $in: ["home", "review"] } } },
);

const locations = mongoose.model("locations", locationSchema);

export default locations;
