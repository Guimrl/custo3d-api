import type { Request, Response } from "express";
import lodash from "lodash";
import { Types } from "mongoose";
import sales from "../models/Sale";
import {
  balanceOf,
  ensureDefaultLocations,
  recordMovements,
  reverseMovements,
} from "../services/inventory";
import { cleanFees, expandCombos, type ItemRow, resolveItems, writeSale } from "../services/saleWriter";
import { monthRange, priceSale } from "../services/sales";
import type { MissingStock, PaymentMethod } from "../types/index";
import { parseDate } from "../utils/dates";
import {
  BadRequestError,
  ConflictError,
  handleError,
  NotFoundError,
} from "../utils/handleError";
import { inTransaction } from "../utils/transaction";

interface ISaleController {
  findAll(req: Request, res: Response): Promise<void>;
  findById(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  cancel(req: Request, res: Response): Promise<void>;
}

const PAYMENT_METHODS: PaymentMethod[] = ["pix", "cash", "card", "other"];

/** Motivo padrão do ajuste gravado quando a venda é confirmada sem estoque. */
const MISSING_STOCK_REASON = "Venda sem estoque registrado";

class SaleController implements ISaleController {
  /** Vendas, mais recentes primeiro. `?month=2026-11` filtra o mês (pela data da venda). */
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      const range = monthRange(req.query.month);
      if (req.query.month && !range) {
        throw new BadRequestError("Mês inválido (use AAAA-MM).");
      }
      const filter = range ? { date: { $gte: range.start, $lt: range.end } } : {};
      const result = await sales.find(filter).sort({ date: -1, createdAt: -1 });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao listar vendas");
    }
  };

  findById = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await sales.findById(req.params.id);
      if (!result) {
        throw new NotFoundError("Venda não encontrada.");
      }

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao buscar venda");
    }
  };

  /**
   * Venda direta: as peças saem da Matriz, cada item gera um movimento de
   * venda e todos os valores ficam congelados. Sem estoque, responde 409 com
   * o que falta; com `confirmMissingStock`, grava antes um ajuste de entrada
   * com motivo e depois a venda, tudo junto.
   */
  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const rows = (Array.isArray(body.items) ? body.items : []) as ItemRow[];
      if (!rows.length) {
        throw new BadRequestError("A venda precisa de pelo menos um item.");
      }
      const date = parseDate(body.date, "Data da venda") ?? new Date();
      const paymentMethod = PAYMENT_METHODS.includes(body.paymentMethod) ? (body.paymentMethod as PaymentMethod) : null;
      const userName = req.user?.name;

      const result = await inTransaction(async (session) => {
        const saleId = new Types.ObjectId();
        const { mainUnit } = await ensureDefaultLocations(session);
        const items = await resolveItems(await expandCombos(rows, session), session);
        const fees = cleanFees(body.fees);
        // Confere as contas antes de olhar o estoque (erro de valor vem primeiro).
        priceSale(items, Number(body.discount) || 0, fees);

        // Quanto falta de cada cor na Matriz (a mesma cor pode estar em dois itens).
        const missing: (MissingStock & { item: (typeof items)[number] })[] = [];
        for (const group of Object.values(lodash.groupBy(items, (item) => String(item.variantId)))) {
          const needed = lodash.sumBy(group, "quantity");
          const available = await balanceOf(group[0].variantId, mainUnit._id, session);
          if (needed > available) {
            missing.push({ productName: group[0].productName, variantName: group[0].variantName, available, needed, item: group[0] });
          }
        }
        if (missing.length && body.confirmMissingStock !== true) {
          const list = missing.map((row) => `${row.productName} ${row.variantName} (há ${row.available}, a venda tira ${row.needed})`).join("; ");
          throw new ConflictError(`Sem estoque suficiente na Matriz: ${list}.`, {
            missing: missing.map((row) => lodash.omit(row, "item")),
          });
        }

        const reason = String(body.missingStockReason ?? "").trim() || MISSING_STOCK_REASON;
        const adjustments = missing.length
          ? await recordMovements(
            missing.map((row) => ({
              date,
              type: "adjustment" as const,
              productId: row.item.productId,
              variantId: row.item.variantId,
              productName: row.productName,
              variantName: row.variantName,
              quantity: row.needed - Math.max(row.available, 0),
              fromLocationId: null,
              toLocationId: mainUnit._id,
              unitCost: row.item.unitCost,
              reason,
              origin: { kind: "sale" as const, id: saleId },
              userName,
            })),
            session,
          )
          : [];

        const sale = await writeSale(
          {
            saleId,
            date,
            channel: "direct",
            locationId: mainUnit._id,
            items,
            discount: Number(body.discount) || 0,
            fees,
            customer: typeof body.customer === "string" ? body.customer : "",
            paymentMethod,
            notes: typeof body.notes === "string" ? body.notes : "",
            userName,
            adjustmentMovementIds: adjustments.map((movement) => movement._id),
          },
          session,
        );

        return sale;
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao registrar venda");
    }
  };

  /**
   * Cancela a venda: muda o status e estorna os movimentos de venda (as peças
   * voltam para o local). A venda continua no histórico e sai das somas.
   */
  cancel = async (req: Request, res: Response): Promise<void> => {
    try {
      const reason = String(req.body?.reason ?? "").trim();
      if (!reason) {
        throw new BadRequestError("Informe o motivo do cancelamento.");
      }

      const result = await inTransaction(async (session) => {
        const sale = await sales.findById(req.params.id).session(session);
        if (!sale) {
          throw new NotFoundError("Venda não encontrada.");
        }
        if (sale.status === "cancelled") {
          throw new BadRequestError("Essa venda já foi cancelada.");
        }

        await reverseMovements(
          sale.items.map((item) => item.movementId),
          `Venda cancelada: ${reason}`,
          session,
          req.user?.name,
        );
        sale.status = "cancelled";
        sale.cancelledAt = new Date();
        sale.cancelReason = reason;

        return sale.save({ session });
      });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao cancelar venda");
    }
  };
}

export default new SaleController();
