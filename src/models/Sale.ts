import mongoose, { type Types } from "mongoose";
import type { PaymentMethod, SaleChannel, SaleStatus } from "../types/index";
import { numberField, schemaOptions } from "./utils";

export interface SaleItemDb {
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
  /** Nomes da época, para a venda não depender do cadastro. */
  productName: string;
  variantName: string;
  quantity: number;
  unitPrice: number;
  /** Desconto da venda rateado neste item. */
  discount: number;
  /** Taxas da venda rateadas neste item. */
  fee: number;
  /** Custo por peça congelado no dia da venda. */
  unitCost: number;
  /** Quantidade × preço − desconto. */
  revenue: number;
  profit: number;
  /** Movimento de venda que tirou as peças do estoque. */
  movementId: Types.ObjectId;
  /** Item que veio de um combo: qual, a posição dele na venda e quantos combos. */
  comboId?: Types.ObjectId | null;
  comboName?: string;
  comboKey?: number | null;
  comboQuantity?: number;
}

export interface SaleDb {
  date: Date;
  channel: SaleChannel;
  status: SaleStatus;
  customer?: string;
  paymentMethod?: PaymentMethod | null;
  /** Local de onde as peças saíram (a Matriz, na venda direta). */
  locationId: Types.ObjectId;
  /** Venda que saiu de um expositor (contagem): o parceiro e o expositor da época. */
  partnerId?: Types.ObjectId | null;
  partnerName?: string;
  displayId?: Types.ObjectId | null;
  displayName?: string;
  displayCountId?: Types.ObjectId | null;
  items: SaleItemDb[];
  fees: { name: string; amount: number }[];
  subtotal: number;
  discount: number;
  total: number;
  feeTotal: number;
  received: number;
  cost: number;
  profit: number;
  pieces: number;
  /** Ajustes de entrada gravados quando a venda foi confirmada sem estoque. */
  adjustmentMovementIds: Types.ObjectId[];
  cancelledAt?: Date | null;
  cancelReason?: string;
  notes?: string;
  userName?: string;
}

const { ObjectId } = mongoose.Schema.Types;

const saleItemSchema = new mongoose.Schema<SaleItemDb>(
  {
    productId: { type: ObjectId, ref: "products", required: true },
    variantId: { type: ObjectId, required: true },
    productName: { type: String, required: true },
    variantName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: numberField(),
    discount: numberField(),
    fee: numberField(),
    unitCost: numberField(),
    revenue: numberField(),
    profit: { type: Number, default: 0 },
    movementId: { type: ObjectId, ref: "stockmovements", required: true },
    comboId: { type: ObjectId, ref: "products", default: null },
    comboName: { type: String },
    comboKey: { type: Number, default: null },
    comboQuantity: { type: Number },
  },
  { _id: false },
);

/**
 * Uma venda de peças da Vitrine, com um ou mais itens. Todos os valores são
 * congelados na gravação; mudar depois o preço ou o custo do produto não
 * altera a venda. Venda não é editada nem apagada: cancelar muda o status e
 * estorna os movimentos.
 */
const saleSchema = new mongoose.Schema<SaleDb>(
  {
    date: { type: Date, required: true },
    channel: { type: String, enum: ["direct", "consignment", "marketplace"], default: "direct" },
    status: { type: String, enum: ["registered", "cancelled"], default: "registered" },
    customer: { type: String, trim: true },
    paymentMethod: { type: String, enum: ["pix", "cash", "card", "other", null], default: null },
    locationId: { type: ObjectId, ref: "locations", required: true },
    partnerId: { type: ObjectId, ref: "partners", default: null },
    partnerName: { type: String, default: "" },
    displayId: { type: ObjectId, ref: "displays", default: null },
    displayName: { type: String, default: "" },
    displayCountId: { type: ObjectId, ref: "displaycounts", default: null },
    items: {
      type: [saleItemSchema],
      validate: { validator: (items: unknown[]) => items.length > 0, message: "A venda precisa de pelo menos um item." },
    },
    fees: { type: [{ _id: false, name: { type: String, trim: true }, amount: numberField() }], default: [] },
    subtotal: numberField(),
    discount: numberField(),
    total: numberField(),
    feeTotal: numberField(),
    received: numberField(),
    cost: numberField(),
    profit: { type: Number, default: 0 },
    pieces: numberField(),
    adjustmentMovementIds: { type: [ObjectId], default: [] },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, trim: true },
    notes: { type: String, trim: true },
    userName: { type: String },
  },
  schemaOptions,
);

saleSchema.index({ date: -1 });
saleSchema.index({ status: 1, date: -1 });
saleSchema.index({ "items.productId": 1 });
saleSchema.index({ displayId: 1, date: -1 });

const sales = mongoose.model("sales", saleSchema);

export default sales;
