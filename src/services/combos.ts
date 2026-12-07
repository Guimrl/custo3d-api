/**
 * Combos: um produto feito de outros produtos (moldura + quadro), vendido por
 * um preço próprio. O combo não tem estoque: na venda, cada componente vira um
 * item com as suas peças, e o preço do combo é dividido entre eles. Funções
 * puras, para testar.
 */
import lodash from "lodash";
import { Types } from "mongoose";
import { BadRequestError } from "../utils/handleError";
import { round2 } from "./calc";
import { prorate } from "./sales";

export interface CleanComponent {
  productId: Types.ObjectId;
  /** null = a cor é escolhida na venda. */
  variantId: Types.ObjectId | null;
  quantity: number;
}

/** Componentes enviados pelo front: produto obrigatório, cor opcional, quantidade inteira ≥ 1. */
export const cleanComponents = (rows: unknown): CleanComponent[] => {
  const list = (Array.isArray(rows) ? rows : []) as { productId?: unknown; variantId?: unknown; quantity?: unknown }[];
  const cleaned = list
    .filter((row) => row?.productId)
    .map((row) => {
      const productId = String(row.productId);
      if (!Types.ObjectId.isValid(productId)) {
        throw new BadRequestError("Componente do combo com produto inválido.");
      }
      const variantId = row.variantId ? String(row.variantId) : "";
      if (variantId && !Types.ObjectId.isValid(variantId)) {
        throw new BadRequestError("Componente do combo com cor inválida.");
      }
      const quantity = Number(row.quantity ?? 1);
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BadRequestError("A quantidade de cada item do combo precisa ser um número inteiro maior que zero.");
      }

      return {
        productId: new Types.ObjectId(productId),
        variantId: variantId ? new Types.ObjectId(variantId) : null,
        quantity,
      };
    });
  if (!cleaned.length) {
    throw new BadRequestError("O combo precisa de pelo menos um item.");
  }

  return cleaned;
};

export interface ComboPart {
  /** Peças deste componente num combo. */
  quantity: number;
  /** Preço do componente vendido avulso, para dividir o preço do combo. */
  listPrice: number;
}

/**
 * Divide o valor dos combos entre os componentes, pelo preço avulso de cada
 * um (em centavos; o último absorve a diferença). Sem preço avulso, divide
 * pela quantidade de peças.
 */
export const splitComboAmount = (parts: ComboPart[], comboQuantity: number, unitPrice: number) => {
  const total = round2(comboQuantity * unitPrice);
  const weights = parts.map((part) => part.quantity * (part.listPrice > 0 ? part.listPrice : 0));
  const useWeights = weights.some((weight) => weight > 0) ? weights : parts.map((part) => part.quantity);

  return prorate(useWeights, total);
};

export interface ComboSaleItem {
  comboId?: unknown;
  comboName?: string;
  comboKey?: number | null;
  comboQuantity?: number;
  revenue: number;
  profit: number;
}

/** Combos vendidos: cada combo de uma venda conta uma vez (pela quantidade), com a soma dos componentes. */
export const comboSales = (sales: { _id?: unknown; items: ComboSaleItem[] }[]) => {
  const lines = sales.flatMap((sale, saleIndex) =>
    sale.items
      .filter((item) => item.comboId)
      // Campos um a um: espalhar um subdocumento do Mongoose não copia os valores.
      .map((item) => ({
        comboId: item.comboId,
        comboName: item.comboName,
        comboQuantity: item.comboQuantity,
        revenue: item.revenue,
        profit: item.profit,
        groupKey: `${String(sale._id ?? saleIndex)}:${item.comboKey ?? 0}`,
      })),
  );
  const byCombo = lodash.groupBy(lines, (line) => String(line.comboId));

  return lodash.orderBy(
    Object.entries(byCombo).map(([comboId, group]) => {
      const revenue = round2(lodash.sumBy(group, "revenue"));
      const profit = round2(lodash.sumBy(group, "profit"));
      const combos = lodash.sumBy(Object.values(lodash.groupBy(group, "groupKey")), (rows) => rows[0].comboQuantity ?? 1);

      return {
        comboId,
        name: group[group.length - 1].comboName ?? "Combo",
        combos,
        revenue,
        profit,
        marginPct: revenue > 0 ? round2((profit / revenue) * 100) : 0,
      };
    }),
    ["combos", "revenue"],
    ["desc", "desc"],
  );
};
