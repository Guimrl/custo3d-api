/**
 * Gravação de venda, usada pela venda direta (página Vendas) e pela contagem
 * de expositor: confere produto e cor, congela o custo médio, rateia os
 * valores, tira as peças do local e grava a venda, tudo na mesma transação.
 */
import lodash from "lodash";
import { type ClientSession, Types } from "mongoose";
import products from "../models/Product";
import sales from "../models/Sale";
import type { PaymentMethod, SaleChannel } from "../types/index";
import { BadRequestError } from "../utils/handleError";
import { averageCost, recordMovements } from "./inventory";
import { splitComboAmount } from "./combos";
import { priceSale, type SaleFee } from "./sales";

/** De qual combo da venda o item veio (vazio = produto avulso). */
export interface ComboRef {
  comboId: Types.ObjectId;
  comboName: string;
  /** Posição do combo na venda: separa dois combos iguais na mesma venda. */
  comboKey: number;
  /** Quantos combos. */
  comboQuantity: number;
}

export interface ItemRow {
  productId?: unknown;
  variantId?: unknown;
  quantity?: unknown;
  unitPrice?: unknown;
  /** Só no combo: a cor escolhida para cada item sem cor fixa, pela posição do item. */
  choices?: unknown;
  combo?: ComboRef;
}

export const toId = (value: unknown, message: string) => {
  if (!(value instanceof Types.ObjectId) && (typeof value !== "string" || !Types.ObjectId.isValid(value))) {
    throw new BadRequestError(message);
  }

  return new Types.ObjectId(String(value));
};

/** Taxas enviadas pelo front: sem nome vira "Taxa"; valor zero sai. */
export const cleanFees = (fees: unknown): SaleFee[] =>
  (Array.isArray(fees) ? fees : [])
    .map((fee: { name?: unknown; amount?: unknown }) => ({
      name: String(fee?.name ?? "").trim() || "Taxa",
      amount: Number(fee?.amount) || 0,
    }))
    .filter((fee) => fee.amount !== 0);

export interface ResolvedItem {
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
  productName: string;
  variantName: string;
  quantity: number;
  unitPrice: number;
  /** Custo médio da cor no dia (ou o custo do cadastro, se nunca foi produzida). */
  unitCost: number;
  suggestedPrice: number;
  consignmentPrice: number;
  combo?: ComboRef;
}

/**
 * Troca cada linha de combo pelos itens dele: quantidade de cada item ×
 * quantidade de combos, a cor fixa ou a escolhida (`choices`) e o preço do
 * combo dividido pelo preço avulso de cada item. Linhas de produto avulso
 * passam iguais.
 */
export const expandCombos = async (rows: ItemRow[], session: ClientSession): Promise<ItemRow[]> => {
  const ids = lodash.uniq(rows.map((row) => String(row.productId ?? ""))).filter((id) => Types.ObjectId.isValid(id));
  const combos = await products.find({ _id: { $in: ids }, kind: "combo" }).session(session);
  if (!combos.length) {
    return rows;
  }
  const componentIds = lodash.uniq(combos.flatMap((combo) => (combo.components ?? []).map((component) => String(component.productId))));
  const parts = await products.find({ _id: { $in: componentIds } }).session(session);

  return rows.flatMap((row, position) => {
    const combo = combos.find((item) => String(item._id) === String(row.productId));
    if (!combo) {
      return [row];
    }
    const comboQuantity = Number(row.quantity);
    if (!Number.isInteger(comboQuantity) || comboQuantity <= 0) {
      throw new BadRequestError(`Informe quantos combos "${combo.name}".`);
    }
    const choices = (row.choices && typeof row.choices === "object" ? row.choices : {}) as Record<string, unknown>;
    const components = combo.components ?? [];
    const amounts = splitComboAmount(
      components.map((component) => ({
        quantity: component.quantity,
        listPrice: parts.find((part) => part._id.equals(component.productId as Types.ObjectId))?.suggestedPrice ?? 0,
      })),
      comboQuantity,
      Number(row.unitPrice) || 0,
    );

    return components.map((component, index) => {
      const part = parts.find((item) => item._id.equals(component.productId as Types.ObjectId));
      const variantId = component.variantId ?? choices[String(index)];
      if (!variantId) {
        throw new BadRequestError(`Escolha a cor de "${part?.name ?? "item"}" no combo "${combo.name}".`);
      }
      const quantity = component.quantity * comboQuantity;

      return {
        productId: component.productId,
        variantId,
        quantity,
        unitPrice: amounts[index] / quantity,
        combo: { comboId: combo._id, comboName: combo.name, comboKey: position, comboQuantity },
      };
    });
  });
};

/**
 * Confere produto e cor de cada linha e traz nomes, preços e o custo médio.
 * Cor arquivada é recusada, a não ser com `allowArchived` (a peça já está
 * num expositor e precisa poder ser contada ou devolvida).
 */
export const resolveItems = async (
  rows: ItemRow[],
  session: ClientSession,
  { allowArchived = false } = {},
): Promise<ResolvedItem[]> => {
  const productIds = lodash.uniq(rows.map((row) => String(row.productId ?? ""))).filter((id) => Types.ObjectId.isValid(id));
  const productList = await products.find({ _id: { $in: productIds } }).session(session);

  // Um por vez: dentro da transação, a sessão não aceita leituras em paralelo.
  const items: ResolvedItem[] = [];
  for (const row of rows) {
    const productId = toId(row.productId, "Escolha o produto de cada item.");
    const variantId = toId(row.variantId, "Escolha a cor de cada item.");
    const product = productList.find((item) => item._id.equals(productId));
    const variant = product?.variants.find((item) => String((item as { _id?: unknown })._id) === String(variantId));
    if (!product || !variant) {
      throw new BadRequestError("Produto ou cor não encontrado.");
    }
    if (product.kind === "combo") {
      throw new BadRequestError(`"${product.name}" é um combo: ele não tem estoque próprio. Movimente as peças de cada item.`);
    }
    if (variant.archived && !allowArchived) {
      throw new BadRequestError(`A cor "${variant.name}" de ${product.name} está arquivada.`);
    }

    items.push({
      productId,
      variantId,
      productName: product.name,
      variantName: variant.name,
      quantity: Number(row.quantity),
      unitPrice: Number(row.unitPrice) || 0,
      unitCost: (await averageCost(variantId, session)) ?? product.unitCost ?? 0,
      suggestedPrice: product.suggestedPrice ?? 0,
      consignmentPrice: product.consignmentPrice ?? 0,
      combo: row.combo,
    });
  }

  return items;
};

export interface SaleToWrite {
  saleId?: Types.ObjectId;
  date: Date;
  channel: SaleChannel;
  /** De onde as peças saem. */
  locationId: Types.ObjectId;
  items: ResolvedItem[];
  discount?: number;
  fees?: SaleFee[];
  customer?: string;
  paymentMethod?: PaymentMethod | null;
  notes?: string;
  userName?: string;
  adjustmentMovementIds?: Types.ObjectId[];
  partnerId?: Types.ObjectId | null;
  partnerName?: string;
  displayId?: Types.ObjectId | null;
  displayName?: string;
  displayCountId?: Types.ObjectId | null;
}

/** Tira as peças do local (um movimento de venda por item) e grava a venda com os valores congelados. */
export const writeSale = async (input: SaleToWrite, session: ClientSession) => {
  const saleId = input.saleId ?? new Types.ObjectId();
  const fees = input.fees ?? [];
  const priced = priceSale(input.items, input.discount ?? 0, fees);

  const movements = await recordMovements(
    input.items.map((item) => ({
      date: input.date,
      type: "sale" as const,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantName: item.variantName,
      quantity: item.quantity,
      fromLocationId: input.locationId,
      toLocationId: null,
      unitCost: item.unitCost,
      origin: { kind: "sale" as const, id: saleId },
      userName: input.userName,
    })),
    session,
  );

  const [sale] = await sales.create(
    [
      {
        _id: saleId,
        date: input.date,
        channel: input.channel,
        status: "registered",
        customer: input.customer ?? "",
        paymentMethod: input.paymentMethod ?? null,
        locationId: input.locationId,
        partnerId: input.partnerId ?? null,
        partnerName: input.partnerName ?? "",
        displayId: input.displayId ?? null,
        displayName: input.displayName ?? "",
        displayCountId: input.displayCountId ?? null,
        items: priced.items.map((row, position) => ({
          ...lodash.pick(row.item, ["productId", "variantId", "productName", "variantName", "quantity", "unitPrice", "unitCost"]),
          ...(row.item.combo ?? {}),
          discount: row.discount,
          fee: row.fee,
          revenue: row.revenue,
          profit: row.profit,
          movementId: movements[position]._id,
        })),
        fees,
        ...lodash.omit(priced, "items"),
        adjustmentMovementIds: input.adjustmentMovementIds ?? [],
        notes: input.notes ?? "",
        userName: input.userName,
      },
    ],
    { session },
  );

  return sale;
};
