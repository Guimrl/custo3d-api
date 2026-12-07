import lodash from "lodash";
import mongoose from "mongoose";
import type { Product as ProductType, ProductVariant } from "../types/index";
import { hexColor, numberField, photoUrl, schemaOptions } from "./utils";

/**
 * Uma cor do produto (Pikachu Normal, Pikachu Shiny). Tem id próprio porque o
 * estoque e as vendas vão apontar para a cor, não só para o produto.
 */
const variantSchema = new mongoose.Schema<ProductVariant>(
  {
    name: { type: String, required: true, trim: true },
    colors: { type: [hexColor], default: undefined },
    colorMode: {
      type: String,
      enum: ["solid", "stripes", "gradient"],
      default: "solid",
    },
    photoUrl,
    archived: { type: Boolean, default: false }, // some da Vitrine, mas continua no histórico
  },
  {
    toJSON: {
      virtuals: true,
      transform: (_document: unknown, json: Record<string, unknown>) =>
        lodash.omit(json, "_id"),
    },
  },
);

/**
 * Produto de catálogo: a peça vendida várias vezes ("Chaveiro Pikachu").
 * Outro personagem = outro produto; outra cor = outra variação.
 */
const productSchema = new mongoose.Schema<ProductType>(
  {
    name: { type: String, required: true, trim: true },
    collectionName: { type: String, trim: true }, // agrupa na Vitrine: "Pokémon"
    description: { type: String },
    photoUrl,
    unitCost: numberField(), // custo de referência por peça (R$)
    suggestedPrice: numberField(), // preço de venda ao cliente (R$)
    consignmentPrice: numberField(), // antigo: o repasse agora vem da parte do parceiro (Parceiros)
    // Preço sugerido ao parceiro (R$): ele pode vender por outro; vazio = o preço de venda.
    partnerPrice: numberField(),
    sourcePrintId: { type: mongoose.Schema.Types.ObjectId, ref: "prints", default: null },
    // Ficha de custo: como o custo por peça foi calculado (máquina, tempo,
    // filamentos, materiais e o detalhamento), congelada no dia da conta.
    costSheet: { type: mongoose.Schema.Types.Mixed, default: null },
    variants: {
      type: [variantSchema],
      validate: {
        validator: (variants: unknown[]) => variants.length > 0,
        message: "O produto precisa de pelo menos uma cor.",
      },
    },
    // Combo: conjunto de outros produtos vendido por um preço próprio. Não tem
    // estoque próprio: na venda, as peças saem dos componentes.
    kind: { type: String, enum: ["simple", "combo"], default: "simple" },
    components: {
      type: [
        {
          _id: false,
          productId: { type: mongoose.Schema.Types.ObjectId, ref: "products", required: true },
          variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
          quantity: { type: Number, required: true, min: 1 },
        },
      ],
      default: [],
    },
    archived: { type: Boolean, default: false },
    notes: { type: String },
  },
  schemaOptions,
);

const products = mongoose.model("products", productSchema);

export default products;
