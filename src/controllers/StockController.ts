import type { Request, Response } from "express";
import { Types } from "mongoose";
import locations from "../models/Location";
import products from "../models/Product";
import stockMovements from "../models/StockMovement";
import {
  averageCost,
  ensureDefaultLocations,
  listBalances,
  recordMovements,
  reverseMovements,
} from "../services/inventory";
import { parseDate } from "../utils/dates";
import { BadRequestError, handleError, NotFoundError } from "../utils/handleError";
import { inTransaction } from "../utils/transaction";

interface IStockController {
  locations(req: Request, res: Response): Promise<void>;
  balances(req: Request, res: Response): Promise<void>;
  movements(req: Request, res: Response): Promise<void>;
  adjust(req: Request, res: Response): Promise<void>;
  reverse(req: Request, res: Response): Promise<void>;
}

const toId = (value: unknown, message: string) => {
  if (typeof value !== "string" || !Types.ObjectId.isValid(value)) {
    throw new BadRequestError(message);
  }

  return new Types.ObjectId(value);
};

class StockController implements IStockController {
  /** Locais de estoque (cria a Matriz e o Em análise na primeira vez). */
  locations = async (_req: Request, res: Response): Promise<void> => {
    try {
      await ensureDefaultLocations();
      const result = await locations.find().sort({ main: -1, type: 1, name: 1 });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao listar locais");
    }
  };

  /** Saldo de cada cor em cada local; `?productId=` filtra um produto. */
  balances = async (req: Request, res: Response): Promise<void> => {
    try {
      const productId = req.query.productId ? toId(req.query.productId, "Produto inválido.") : undefined;
      const result = await listBalances(productId);

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao calcular o estoque");
    }
  };

  /** Histórico de movimentos na ordem em que foram registrados (mais recentes primeiro), com quem já foi estornado. */
  movements = async (req: Request, res: Response): Promise<void> => {
    try {
      const filter = req.query.productId ? { productId: toId(req.query.productId, "Produto inválido.") } : {};
      const limit = Math.min(Number(req.query.limit) || 200, 1000);
      const result = await stockMovements.find(filter).sort({ createdAt: -1 }).limit(limit);
      const reversals = await stockMovements.find({ reversalOf: { $in: result.map((movement) => movement._id) } }, { reversalOf: 1 });
      const reversedBy = new Map(reversals.map((reversal) => [String(reversal.reversalOf), String(reversal._id)]));

      res.status(200).json(
        result.map((movement) => ({ ...movement.toJSON(), reversedById: reversedBy.get(String(movement._id)) ?? null })),
      );
    } catch (error) {
      handleError(res, error, "Erro ao listar movimentos");
    }
  };

  /**
   * Ajuste manual com motivo: entrada (achou peças a mais) ou saída (achou a
   * menos). Saída maior que o saldo é bloqueada.
   */
  adjust = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const productId = toId(body.productId, "Escolha o produto.");
      const variantId = toId(body.variantId, "Escolha a cor.");
      const isEntry = body.direction !== "out";

      const result = await inTransaction(async (session) => {
        const product = await products.findById(productId).session(session);
        const variant = product?.variants.find((item) => String((item as { _id?: unknown })._id) === String(variantId));
        if (!product || !variant) {
          throw new NotFoundError("Produto ou cor não encontrado.");
        }
        if (product.kind === "combo") {
          throw new BadRequestError("Combo não tem estoque próprio: ajuste as peças de cada item.");
        }
        const locationId = body.locationId
          ? toId(body.locationId, "Local inválido.")
          : (await ensureDefaultLocations(session)).mainUnit._id;
        const unitCost = (await averageCost(variantId, session)) ?? product.unitCost;

        const [movement] = await recordMovements(
          [
            {
              date: parseDate(body.date, "Data do ajuste") ?? new Date(),
              type: "adjustment",
              productId,
              variantId,
              productName: product.name,
              variantName: variant.name,
              quantity: Number(body.quantity),
              fromLocationId: isEntry ? null : locationId,
              toLocationId: isEntry ? locationId : null,
              unitCost,
              reason: typeof body.reason === "string" ? body.reason : "",
              origin: { kind: "manual", id: null },
              userName: req.user?.name,
            },
          ],
          session,
        );

        return movement;
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao ajustar estoque");
    }
  };

  /**
   * Estorna um ajuste manual. Produção se desfaz editando ou excluindo a
   * impressão, para a impressão e o estoque não ficarem diferentes.
   */
  reverse = async (req: Request, res: Response): Promise<void> => {
    try {
      const movementId = toId(req.params.id, "Movimento inválido.");
      const reason = String(req.body?.reason ?? "").trim() || "Estorno de ajuste";

      const result = await inTransaction(async (session) => {
        const movement = await stockMovements.findById(movementId).session(session);
        if (!movement) {
          throw new NotFoundError("Movimento não encontrado.");
        }
        if (movement.origin.kind !== "manual") {
          throw new BadRequestError("Só ajustes manuais são estornados aqui. Produção se desfaz pela impressão.");
        }

        return reverseMovements([movementId], reason, session, req.user?.name);
      });

      res.status(201).json(result[0]);
    } catch (error) {
      handleError(res, error, "Erro ao estornar movimento");
    }
  };
}

export default new StockController();
