/**
 * Regras do expositor que não dependem do banco: a conta da contagem e
 * quando é preciso contar antes de mudar de parceiro. Funções puras, para
 * testar.
 */
import lodash from "lodash";
import { BadRequestError } from "../utils/handleError";

/** Contagem vale por este tempo para liberar a mudança de parceiro. */
export const COUNT_VALID_HOURS = 24;

export interface StockLine {
  productId: unknown;
  variantId: unknown;
  productName: string;
  variantName: string;
  /** Peças que o sistema diz estarem no expositor. */
  quantity: number;
}

export interface CountedLine {
  variantId?: unknown;
  remaining?: unknown;
  /** Preço pelo qual a peça foi vendida ao cliente (na Matriz ou no parceiro). */
  unitPrice?: unknown;
}

/**
 * Cruza o estoque do expositor com o que sobrou na contagem. Toda cor com
 * peças precisa ser contada; sobrar mais do que havia é recusado (as peças
 * que faltam no sistema entram antes, por "Adicionar").
 *
 * `priceOf` dá o preço de venda padrão da cor (o cliente pagou); `keepPct` é
 * a parte que fica conosco: 100 na Matriz, 100 − parte do parceiro nele.
 */
export const countLines = <T extends StockLine>(stock: T[], counted: CountedLine[], priceOf: (line: T) => number, keepPct = 100) => {
  const byVariant = new Map(counted.map((row) => [String(row.variantId ?? ""), row]));

  return stock
    .filter((line) => line.quantity > 0)
    .map((line) => {
      const row = byVariant.get(String(line.variantId));
      const remaining = Number(row?.remaining);
      if (!row || row.remaining === "" || row.remaining === null || row.remaining === undefined || !Number.isInteger(remaining) || remaining < 0) {
        throw new BadRequestError(`Informe quantas peças de ${line.productName} ${line.variantName} sobraram (número inteiro, zero ou mais).`);
      }
      if (remaining > line.quantity) {
        throw new BadRequestError(
          `Sobraram ${remaining} de ${line.productName} ${line.variantName}, mas o expositor tinha ${line.quantity}. Adicione as peças que faltam no sistema antes de contar.`,
        );
      }
      const price = row.unitPrice === undefined || row.unitPrice === "" || row.unitPrice === null ? priceOf(line) : Number(row.unitPrice);
      if (!Number.isFinite(price) || price < 0) {
        throw new BadRequestError(`Preço inválido para ${line.productName} ${line.variantName}.`);
      }

      return {
        line,
        expected: line.quantity,
        remaining,
        sold: line.quantity - remaining,
        /** Preço pago pelo cliente. */
        shelfPrice: price,
        /** O que fica conosco por peça (o repasse, num parceiro). */
        unitPrice: Math.round(price * keepPct) / 100,
      };
    });
};

/** Peças vendidas na contagem. */
export const soldPieces = (lines: { sold: number }[]) => lodash.sumBy(lines, "sold");

/**
 * Mudar de parceiro com peças no expositor exige uma contagem recente: sem
 * ela, o que foi vendido no parceiro atual seria lançado no novo.
 */
export const needsCountBeforeMove = (pieces: number, lastCountAt: Date | null | undefined, now = new Date()) =>
  pieces > 0 && (!lastCountAt || now.getTime() - lastCountAt.getTime() > COUNT_VALID_HOURS * 60 * 60 * 1000);

export interface MoveRow {
  productId?: unknown;
  variantId?: unknown;
  quantity?: unknown;
}

/** Linhas de adicionar/remover/transferir: junta a mesma cor e recusa quantidade inválida. */
export const cleanMoveRows = (rows: unknown): { productId: string; variantId: string; quantity: number }[] => {
  const list = (Array.isArray(rows) ? rows : []) as MoveRow[];
  const parsed = list
    .map((row) => ({ productId: String(row.productId ?? ""), variantId: String(row.variantId ?? ""), quantity: Number(row.quantity) }))
    .filter((row) => row.variantId && row.quantity !== 0);
  parsed.forEach((row) => {
    if (!Number.isInteger(row.quantity) || row.quantity < 0) {
      throw new BadRequestError("A quantidade de cada cor precisa ser um número inteiro maior que zero.");
    }
  });

  return Object.values(lodash.groupBy(parsed, "variantId")).map((group) => ({
    productId: group[0].productId,
    variantId: group[0].variantId,
    quantity: lodash.sumBy(group, "quantity"),
  }));
};
