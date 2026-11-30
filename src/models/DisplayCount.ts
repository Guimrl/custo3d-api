import mongoose, { type Types } from "mongoose";
import { schemaOptions } from "./utils";

export interface DisplayCountLine {
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
  productName: string;
  variantName: string;
  /** Peças que o sistema esperava no expositor. */
  expected: number;
  /** Peças que sobraram (contadas). */
  remaining: number;
  /** expected − remaining: viram venda. */
  sold: number;
  /** Preço pago pelo cliente (no parceiro, o que ele cobrou). */
  shelfPrice: number;
  /** O que fica conosco por peça (o repasse, num parceiro). */
  unitPrice: number;
}

export interface DisplayCountDb {
  date: Date;
  displayId: Types.ObjectId;
  displayName: string;
  partnerId: Types.ObjectId;
  partnerName: string;
  /** Parceiro próprio (Matriz): o vendido é venda direta; senão, consignada. */
  own: boolean;
  /** Parte do parceiro (%) usada no repasse; 0 na Matriz. */
  storeSharePct: number;
  lines: DisplayCountLine[];
  /** Venda gerada pelo que faltou (null se nada vendeu). */
  saleId?: Types.ObjectId | null;
  notes?: string;
  userName?: string;
}

const { ObjectId } = mongoose.Schema.Types;

/**
 * Uma contagem de expositor: quanto havia, quanto sobrou e quanto vendeu de
 * cada cor. O vendido vira uma venda (cancelar a venda devolve as peças ao
 * expositor); a contagem fica como registro.
 */
const displayCountSchema = new mongoose.Schema<DisplayCountDb>(
  {
    date: { type: Date, required: true },
    displayId: { type: ObjectId, ref: "displays", required: true },
    displayName: { type: String, required: true },
    partnerId: { type: ObjectId, ref: "partners", required: true },
    partnerName: { type: String, required: true },
    own: { type: Boolean, default: false },
    storeSharePct: { type: Number, default: 0 },
    lines: [
      {
        _id: false,
        productId: { type: ObjectId, ref: "products", required: true },
        variantId: { type: ObjectId, required: true },
        productName: { type: String, required: true },
        variantName: { type: String, required: true },
        expected: { type: Number, required: true },
        remaining: { type: Number, required: true },
        sold: { type: Number, required: true },
        shelfPrice: { type: Number, default: 0 },
        unitPrice: { type: Number, default: 0 },
      },
    ],
    saleId: { type: ObjectId, ref: "sales", default: null },
    notes: { type: String, trim: true, default: "" },
    userName: { type: String },
  },
  schemaOptions,
);

displayCountSchema.index({ displayId: 1, date: -1 });

const displayCounts = mongoose.model("displaycounts", displayCountSchema);

export default displayCounts;
