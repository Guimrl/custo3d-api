/**
 * Estoque de peças prontas: o saldo de cada cor em cada local é sempre a soma
 * dos movimentos. Aqui ficam as regras de integridade (quantidade positiva,
 * motivo obrigatório, nenhum local negativo) e o estorno.
 */
import lodash from "lodash";
import { type ClientSession, Types } from "mongoose";
import locations from "../models/Location";
import stockMovements, { type StockMovementDb } from "../models/StockMovement";
import type { LocationType, MovementType } from "../types/index";
import { BadRequestError } from "../utils/handleError";
import { round2 } from "./calc";

/** Locais criados automaticamente. */
const DEFAULT_LOCATIONS: { filter: Record<string, unknown>; location: { type: LocationType; name: string; main: boolean } }[] = [
  { filter: { type: "unit", main: true }, location: { type: "unit", name: "Matriz", main: true } },
  { filter: { type: "review" }, location: { type: "review", name: "Em análise", main: false } },
];

/** Tipos que exigem motivo escrito. */
const NEEDS_REASON: MovementType[] = ["adjustment", "loss"];

export type NewMovement = Omit<StockMovementDb, "reversalOf"> & { reversalOf?: Types.ObjectId | null };

/** Garante a unidade Matriz e o Em análise e devolve os dois. */
export const ensureDefaultLocations = async (session?: ClientSession) => {
  const [mainUnit, review] = await Promise.all(
    DEFAULT_LOCATIONS.map(({ filter, location }) =>
      locations.findOneAndUpdate(
        filter,
        { $setOnInsert: location },
        { upsert: true, new: true, session },
      ),
    ),
  );

  return { mainUnit: mainUnit!, review: review! };
};

/** Quantidade de uma cor num local (entradas − saídas). */
export const balanceOf = async (
  variantId: Types.ObjectId,
  locationId: Types.ObjectId,
  session?: ClientSession,
): Promise<number> => {
  const [result] = await stockMovements
    .aggregate<{ quantity: number }>([
      { $match: { variantId, $or: [{ toLocationId: locationId }, { fromLocationId: locationId }] } },
      {
        $group: {
          _id: null,
          quantity: {
            $sum: { $cond: [{ $eq: ["$toLocationId", locationId] }, "$quantity", { $multiply: ["$quantity", -1] }] },
          },
        },
      },
    ])
    .session(session ?? null);

  return result?.quantity ?? 0;
};

/** Saldo de cada cor em cada local (só os diferentes de zero). */
export const listBalances = async (productId?: Types.ObjectId) =>
  stockMovements.aggregate<{ productId: Types.ObjectId; variantId: Types.ObjectId; locationId: Types.ObjectId; quantity: number }>([
    ...(productId ? [{ $match: { productId } }] : []),
    {
      $project: {
        productId: 1,
        variantId: 1,
        entries: [
          { locationId: "$toLocationId", quantity: "$quantity" },
          { locationId: "$fromLocationId", quantity: { $multiply: ["$quantity", -1] } },
        ],
      },
    },
    { $unwind: "$entries" },
    { $match: { "entries.locationId": { $ne: null } } },
    {
      $group: {
        _id: { productId: "$productId", variantId: "$variantId", locationId: "$entries.locationId" },
        quantity: { $sum: "$entries.quantity" },
      },
    },
    { $match: { quantity: { $ne: 0 } } },
    { $project: { _id: 0, productId: "$_id.productId", variantId: "$_id.variantId", locationId: "$_id.locationId", quantity: 1 } },
  ]);

/** Peças de cada cor num local (só as com saldo positivo), com os nomes do último movimento. */
export const stockAt = async (locationId: Types.ObjectId, session?: ClientSession) =>
  stockMovements
    .aggregate<{ productId: Types.ObjectId; variantId: Types.ObjectId; productName: string; variantName: string; quantity: number }>([
      { $match: { $or: [{ toLocationId: locationId }, { fromLocationId: locationId }] } },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: "$variantId",
          productId: { $last: "$productId" },
          productName: { $last: "$productName" },
          variantName: { $last: "$variantName" },
          quantity: {
            $sum: { $cond: [{ $eq: ["$toLocationId", locationId] }, "$quantity", { $multiply: ["$quantity", -1] }] },
          },
        },
      },
      { $match: { quantity: { $gt: 0 } } },
      { $sort: { productName: 1, variantName: 1 } },
      { $project: { _id: 0, variantId: "$_id", productId: 1, productName: 1, variantName: 1, quantity: 1 } },
    ])
    .session(session ?? null);

/** Quantidade total de cada cor, somando todos os locais. */
export const totalsByVariant = async (productId: Types.ObjectId, session?: ClientSession) => {
  const rows = await stockMovements
    .aggregate<{ _id: Types.ObjectId; quantity: number }>([
      { $match: { productId } },
      {
        $group: {
          _id: "$variantId",
          quantity: {
            $sum: {
              $add: [
                { $cond: [{ $ne: ["$toLocationId", null] }, "$quantity", 0] },
                { $cond: [{ $ne: ["$fromLocationId", null] }, { $multiply: ["$quantity", -1] }, 0] },
              ],
            },
          },
        },
      },
    ])
    .session(session ?? null);

  return new Map(rows.map((row) => [String(row._id), row.quantity]));
};

/**
 * Custo médio das peças produzidas de cada cor. Produção estornada (impressão
 * editada ou excluída) sai da conta: o estorno tem a mesma quantidade e custo,
 * com o sinal trocado.
 */
export const averageCosts = async (variantIds?: Types.ObjectId[], session?: ClientSession): Promise<Map<string, number>> => {
  const sign = { $cond: [{ $eq: ["$reversalOf", null] }, 1, -1] };
  const rows = await stockMovements
    .aggregate<{ _id: Types.ObjectId; cost: number; quantity: number }>([
      { $match: { type: "production", ...(variantIds ? { variantId: { $in: variantIds } } : {}) } },
      {
        $group: {
          _id: "$variantId",
          cost: { $sum: { $multiply: ["$quantity", "$unitCost", sign] } },
          quantity: { $sum: { $multiply: ["$quantity", sign] } },
        },
      },
    ])
    .session(session ?? null);

  return new Map(rows.filter((row) => row.quantity > 0).map((row) => [String(row._id), round2(row.cost / row.quantity)]));
};

/** Custo médio das peças produzidas daquela cor (ajustes e vendas); null se nunca foi produzida. */
export const averageCost = async (variantId: Types.ObjectId, session?: ClientSession): Promise<number | null> =>
  (await averageCosts([variantId], session)).get(String(variantId)) ?? null;

/** Confere cada movimento antes de gravar; lança BadRequestError com a mensagem para o usuário. */
export const validateMovement = (movement: Pick<NewMovement, "type" | "quantity" | "fromLocationId" | "toLocationId" | "reason">) => {
  if (!Number.isInteger(movement.quantity) || movement.quantity <= 0) {
    throw new BadRequestError("A quantidade precisa ser um número inteiro maior que zero.");
  }
  if (!movement.fromLocationId && !movement.toLocationId) {
    throw new BadRequestError("O movimento precisa de um local de origem ou de destino.");
  }
  if (NEEDS_REASON.includes(movement.type) && !movement.reason?.trim()) {
    throw new BadRequestError("Informe o motivo do ajuste ou da perda.");
  }
};

/**
 * Grava os movimentos de uma operação. Bloqueia qualquer saída maior que o
 * saldo do local (somando as saídas da mesma cor e local na mesma operação).
 */
export const recordMovements = async (movements: NewMovement[], session: ClientSession) => {
  movements.forEach(validateMovement);

  const outgoing = lodash.groupBy(
    movements.filter((movement) => movement.fromLocationId),
    (movement) => `${movement.variantId}:${movement.fromLocationId}`,
  );
  for (const group of Object.values(outgoing)) {
    const [first] = group;
    const needed = lodash.sumBy(group, "quantity");
    const available = await balanceOf(first.variantId, first.fromLocationId!, session);
    if (needed > available) {
      throw new BadRequestError(
        `Estoque insuficiente de ${first.productName} ${first.variantName}: há ${available} e a operação tira ${needed}.`,
      );
    }
  }

  return stockMovements.insertMany(movements, { session });
};

/**
 * Estorna movimentos: grava o inverso de cada um (origem e destino trocados),
 * apontando para o original. Um movimento só pode ser estornado uma vez, e
 * um estorno não é estornado.
 */
export const reverseMovements = async (
  ids: Types.ObjectId[],
  reason: string,
  session: ClientSession,
  userName?: string,
) => {
  if (!ids.length) {
    return [];
  }

  const originals = await stockMovements.find({ _id: { $in: ids } }).session(session);
  if (originals.length !== ids.length) {
    throw new BadRequestError("Movimento não encontrado.");
  }
  if (originals.some((movement) => movement.reversalOf)) {
    throw new BadRequestError("Um estorno não pode ser estornado.");
  }
  const alreadyReversed = await stockMovements.exists({ reversalOf: { $in: ids } }).session(session);
  if (alreadyReversed) {
    throw new BadRequestError("Esse movimento já foi estornado.");
  }

  return recordMovements(
    originals.map((movement) => ({
      date: new Date(),
      type: movement.type,
      productId: movement.productId,
      variantId: movement.variantId,
      productName: movement.productName,
      variantName: movement.variantName,
      quantity: movement.quantity,
      fromLocationId: movement.toLocationId ?? null,
      toLocationId: movement.fromLocationId ?? null,
      unitCost: movement.unitCost,
      reason,
      origin: { kind: movement.origin.kind, id: movement.origin.id ?? null },
      reversalOf: movement._id,
      userName,
    })),
    session,
  );
};

export interface ProducedUnitInput {
  variantId?: unknown;
  quantity?: unknown;
}

/** Peças por cor enviadas pelo front: só ids válidos e quantidades inteiras maiores que zero. */
export const cleanProducedUnits = (units: unknown): { variantId: Types.ObjectId; quantity: number }[] => {
  const rows = (Array.isArray(units) ? units : []) as ProducedUnitInput[];

  return rows
    .map((row) => ({ variantId: String(row.variantId ?? ""), quantity: Number(row.quantity) || 0 }))
    .filter((row) => Types.ObjectId.isValid(row.variantId) && row.quantity > 0)
    .map((row) => {
      if (!Number.isInteger(row.quantity)) {
        throw new BadRequestError("A quantidade de peças por cor precisa ser um número inteiro.");
      }

      return { variantId: new Types.ObjectId(row.variantId), quantity: row.quantity };
    });
};

/** Custo por peça da produção: total do lote (com a margem de falha) ÷ peças boas. */
export const productionUnitCost = (totalCost: number, units: { quantity: number }[]): number => {
  const pieces = lodash.sumBy(units, "quantity");

  return pieces > 0 ? round2(totalCost / pieces) : 0;
};
