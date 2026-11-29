import mongoose, { type Types } from "mongoose";
import type { LocationType } from "../types/index";
import { schemaOptions } from "./utils";

export interface LocationDb {
  name: string;
  type: LocationType;
  /** A unidade matriz (filial principal): recebe a produção e os ajustes. */
  main: boolean;
  /** Expositor que este local representa (tipo display). */
  displayId?: Types.ObjectId | null;
}

/**
 * Onde as peças prontas estão: as unidades (filiais; a Matriz é a principal),
 * Em análise e, nas próximas fases, cada expositor e cada marketplace.
 */
const locationSchema = new mongoose.Schema<LocationDb>(
  {
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ["unit", "review", "display", "marketplace"],
      required: true,
    },
    main: { type: Boolean, default: false },
    displayId: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  schemaOptions,
);

// Uma Matriz só, e um Em análise só.
locationSchema.index({ main: 1 }, { unique: true, partialFilterExpression: { main: true } });
locationSchema.index({ type: 1 }, { unique: true, partialFilterExpression: { type: "review" } });

const locations = mongoose.model("locations", locationSchema);

export default locations;
