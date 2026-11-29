import type { Request, Response } from "express";
import lodash from "lodash";
import { Types } from "mongoose";
import products from "../models/Product";
import sales from "../models/Sale";
import {
  averageCost,
  balanceOf,
  ensureDefaultLocations,
  recordMovements,
  reverseMovements,
} from "../services/inventory";
import { monthRange, priceSale, type SaleFee } from "../services/sales";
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

interface ItemInput {
  productId?: unknown;
  variantId?: unknown;
  quantity?: unknown;
  unitPrice?: unknown;
}

const toId = (value: unknown, message: string) => {
  if (typeof value !== "string" || !Types.ObjectId.isValid(value)) {
    throw new BadRequestError(message);
  }

  return new Types.ObjectId(value);
};

const cleanFees = (fees: unknown): SaleFee[] =>
  (Array.isArray(fees) ? fees : [])
    .map((fee: { name?: unknown; amount?: unknown }) => ({
      name: String(fee?.name ?? "").trim() || "Taxa",
      amount: Number(fee?.amount) || 0,
    }))
    .filter((fee) => fee.amount !== 0);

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
      const rows = (Array.isArray(body.items) ? body.items : []) as ItemInput[];
      if (!rows.length) {
        throw new BadRequestError("A venda precisa de pelo menos um item.");
      }
      const date = parseDate(body.date, "Data da venda") ?? new Date();
      const paymentMethod = PAYMENT_METHODS.includes(body.paymentMethod) ? (body.paymentMethod as PaymentMethod) : null;
      const userName = req.user?.name;

      const result = await inTransaction(async (session) => {
        const saleId = new Types.ObjectId();
        const { mainUnit } = await ensureDefaultLocations(session);
        const productIds = lodash.uniq(rows.map((row) => String(row.productId ?? "")));
        const productList = await products
          .find({ _id: { $in: productIds.filter((id) => Types.ObjectId.isValid(id)) } })
          .session(session);

        // Um por vez: dentro da transação, a sessão não aceita leituras em paralelo.
        const items = [];
        for (const row of rows) {
          const productId = toId(row.productId, "Escolha o produto de cada item.");
          const variantId = toId(row.variantId, "Escolha a cor de cada item.");
          const product = productList.find((item) => item._id.equals(productId));
          const variant = product?.variants.find((item) => String((item as { _id?: unknown })._id) === String(variantId));
          if (!product || !variant) {
            throw new BadRequestError("Produto ou cor da venda não encontrado.");
          }
          if (variant.archived) {
            throw new BadRequestError(`A cor "${variant.name}" de ${product.name} está arquivada.`);
          }

          items.push({
            productId,
            variantId,
            productName: product.name,
            variantName: variant.name,
            quantity: Number(row.quantity),
            unitPrice: Number(row.unitPrice),
            unitCost: (await averageCost(variantId, session)) ?? product.unitCost ?? 0,
          });
        }
        const fees = cleanFees(body.fees);
        const priced = priceSale(items, Number(body.discount) || 0, fees);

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

        const movements = await recordMovements(
          items.map((item) => ({
            date,
            type: "sale" as const,
            productId: item.productId,
            variantId: item.variantId,
            productName: item.productName,
            variantName: item.variantName,
            quantity: item.quantity,
            fromLocationId: mainUnit._id,
            toLocationId: null,
            unitCost: item.unitCost,
            origin: { kind: "sale" as const, id: saleId },
            userName,
          })),
          session,
        );

        const [sale] = await sales.create(
          [
            {
              _id: saleId,
              date,
              channel: "direct",
              status: "registered",
              customer: typeof body.customer === "string" ? body.customer : "",
              paymentMethod,
              locationId: mainUnit._id,
              items: priced.items.map((row, position) => ({
                ...row.item,
                discount: row.discount,
                fee: row.fee,
                revenue: row.revenue,
                profit: row.profit,
                movementId: movements[position]._id,
              })),
              fees,
              ...lodash.omit(priced, "items"),
              adjustmentMovementIds: adjustments.map((movement) => movement._id),
              notes: typeof body.notes === "string" ? body.notes : "",
              userName,
            },
          ],
          { session },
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
