import mongoose, { type Types } from "mongoose";
import type { MovementOriginKind, MovementType } from "../types/index";
import { numberField, schemaOptions } from "./utils";

export interface StockMovementDb {
  date: Date;
  type: MovementType;
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
  /** Nomes da época, para o histórico não depender do cadastro. */
  productName: string;
  variantName: string;
  quantity: number;
  fromLocationId?: Types.ObjectId | null;
  toLocationId?: Types.ObjectId | null;
  /** Custo por peça congelado no movimento. */
  unitCost: number;
  reason?: string;
  /** Operação que gerou o movimento. */
  origin: { kind: MovementOriginKind; id?: Types.ObjectId | null };
  /** Este movimento desfaz aquele (estorno). */
  reversalOf?: Types.ObjectId | null;
  userName?: string;
}

const { ObjectId } = mongoose.Schema.Types;

/**
 * Toda entrada, saída ou transferência de peças prontas. O saldo de cada cor em
 * cada local é a soma dos movimentos; nenhum movimento é editado ou apagado:
 * erro se corrige com um estorno (reversalOf).
 */
const stockMovementSchema = new mongoose.Schema<StockMovementDb>(
  {
    date: { type: Date, required: true },
    type: {
      type: String,
      enum: ["production", "transfer", "sale", "return", "loss", "adjustment"],
      required: true,
    },
    productId: { type: ObjectId, ref: "products", required: true },
    variantId: { type: ObjectId, required: true },
    productName: { type: String, required: true },
    variantName: { type: String, required: true },
    quantity: {
      type: Number,
      required: true,
      min: [1, "A quantidade precisa ser maior que zero."],
      validate: { validator: Number.isInteger, message: "A quantidade precisa ser um número inteiro." },
    },
    fromLocationId: { type: ObjectId, ref: "locations", default: null },
    toLocationId: { type: ObjectId, ref: "locations", default: null },
    unitCost: numberField(),
    reason: { type: String, trim: true },
    origin: {
      kind: {
        type: String,
        enum: ["print", "manual", "sale", "display", "visit", "review"],
        required: true,
      },
      id: { type: ObjectId, default: null },
    },
    reversalOf: { type: ObjectId, ref: "stockmovements", default: null },
    userName: { type: String },
  },
  schemaOptions,
);

stockMovementSchema.index({ productId: 1, variantId: 1 });
stockMovementSchema.index({ toLocationId: 1 });
stockMovementSchema.index({ fromLocationId: 1 });
stockMovementSchema.index({ date: -1 });
stockMovementSchema.index({ reversalOf: 1 });

const stockMovements = mongoose.model("stockmovements", stockMovementSchema);

export default stockMovements;
