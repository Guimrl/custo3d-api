/**
 * Contas da venda: rateio do desconto e das taxas entre os itens e os totais
 * congelados. Funções puras, sem banco, para dar para testar com os números
 * dos critérios de aceite.
 */
import lodash from "lodash";
import { BadRequestError } from "../utils/handleError";
import { round2 } from "./calc";

/** Primeiro dia do mês e primeiro dia do mês seguinte ("2026-11" → 01/11 e 01/12, em UTC). */
export const monthRange = (month: unknown): { start: Date; end: Date } | null => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month ?? ""));
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) {
    return null;
  }

  return { start: new Date(Date.UTC(year, monthIndex, 1)), end: new Date(Date.UTC(year, monthIndex + 1, 1)) };
};

/**
 * Divide `amount` proporcionalmente aos pesos, em centavos. O último item
 * absorve a diferença do arredondamento, para a soma bater com o valor.
 */
export const prorate = (weights: number[], amount: number): number[] => {
  const totalWeight = lodash.sum(weights);
  if (!amount || !totalWeight) {
    return weights.map(() => 0);
  }

  let allocated = 0;

  return weights.map((weight, position) => {
    if (position === weights.length - 1) {
      return round2(amount - allocated);
    }
    const part = round2((amount * weight) / totalWeight);
    allocated = round2(allocated + part);

    return part;
  });
};

export interface SaleItemInput {
  quantity: number;
  unitPrice: number;
  /** Custo por peça congelado (custo médio da cor no dia). */
  unitCost: number;
}

export interface SaleFee {
  name: string;
  amount: number;
}

export interface PricedItem<T extends SaleItemInput> {
  item: T;
  /** Parte do desconto da venda que cabe a este item. */
  discount: number;
  /** Parte das taxas da venda que cabe a este item. */
  fee: number;
  /** Quantidade × preço − desconto rateado. */
  revenue: number;
  /** Receita − taxa rateada − custo. */
  profit: number;
}

/**
 * Calcula os valores congelados da venda. Desconto e taxas são rateados pelo
 * valor de cada item, para o lucro por produto ficar certo.
 */
export const priceSale = <T extends SaleItemInput>(items: T[], discountInput: number, fees: SaleFee[]) => {
  if (!items.length) {
    throw new BadRequestError("A venda precisa de pelo menos um item.");
  }
  items.forEach((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new BadRequestError("A quantidade de cada item precisa ser um número inteiro maior que zero.");
    }
    if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) {
      throw new BadRequestError("O preço de cada item precisa ser zero ou mais.");
    }
  });

  const gross = items.map((item) => round2(item.quantity * item.unitPrice));
  const subtotal = round2(lodash.sum(gross));
  const discount = round2(discountInput || 0);
  if (discount < 0 || discount > subtotal) {
    throw new BadRequestError("O desconto precisa ficar entre zero e o valor dos itens.");
  }
  if (fees.some((fee) => !Number.isFinite(fee.amount) || fee.amount < 0)) {
    throw new BadRequestError("As taxas precisam ser zero ou mais.");
  }

  const total = round2(subtotal - discount);
  const feeTotal = round2(lodash.sumBy(fees, "amount"));
  if (feeTotal > total) {
    throw new BadRequestError("As taxas não podem passar do total da venda.");
  }

  const discounts = prorate(gross, discount);
  const itemFees = prorate(gross, feeTotal);
  const priced: PricedItem<T>[] = items.map((item, position) => {
    const revenue = round2(gross[position] - discounts[position]);

    return {
      item,
      discount: discounts[position],
      fee: itemFees[position],
      revenue,
      profit: round2(revenue - itemFees[position] - item.quantity * item.unitCost),
    };
  });
  const cost = round2(lodash.sumBy(items, (item) => item.quantity * item.unitCost));

  return {
    items: priced,
    subtotal,
    discount,
    total,
    feeTotal,
    /** O que fica para nós: total − taxas. */
    received: round2(total - feeTotal),
    cost,
    profit: round2(total - feeTotal - cost),
    pieces: lodash.sumBy(items, "quantity"),
  };
};
