import type { Request, Response } from "express";
import lodash from "lodash";
import { type ClientSession, Types } from "mongoose";
import displays from "../models/Display";
import displayCounts from "../models/DisplayCount";
import locations from "../models/Location";
import partners from "../models/Partner";
import products from "../models/Product";
import stockMovements from "../models/StockMovement";
import { cleanMoveRows, countLines, needsCountBeforeMove, soldPieces } from "../services/displays";
import {
  averageCosts,
  balanceOf,
  ensureDefaultLocations,
  listBalances,
  recordMovements,
  stockAt,
} from "../services/inventory";
import { ensureOwnPartner } from "../services/partners";
import { partnerConsignmentPrice, partnerShelfPrice } from "../services/products";
import { cleanFees, type ResolvedItem, resolveItems, toId, writeSale } from "../services/saleWriter";
import { round2 } from "../services/calc";
import type { PaymentMethod } from "../types/index";
import { parseDate } from "../utils/dates";
import { BadRequestError, ConflictError, handleError, NotFoundError } from "../utils/handleError";
import { inTransaction } from "../utils/transaction";

interface IDisplayController {
  findAll(req: Request, res: Response): Promise<void>;
  history(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  put(req: Request, res: Response): Promise<void>;
  delete(req: Request, res: Response): Promise<void>;
  stock(req: Request, res: Response): Promise<void>;
  transfer(req: Request, res: Response): Promise<void>;
  assign(req: Request, res: Response): Promise<void>;
  count(req: Request, res: Response): Promise<void>;
}

const PAYMENT_METHODS: PaymentMethod[] = ["pix", "cash", "card", "other"];

/** Motivo do ajuste gravado quando o expositor recebe peças que não estavam no estoque da Matriz. */
const MISSING_STOCK_REASON = "Abastecimento de expositor sem estoque registrado";

const loadDisplay = async (id: unknown, session?: ClientSession) => {
  const display = await displays.findById(toId(id, "Expositor inválido.")).session(session ?? null);
  if (!display) {
    throw new NotFoundError("Expositor não encontrado.");
  }

  return display;
};

const loadPartner = async (id: unknown, session?: ClientSession) => {
  const partner = await partners.findById(toId(id, "Escolha o parceiro.")).session(session ?? null);
  if (!partner) {
    throw new NotFoundError("Parceiro não encontrado.");
  }

  return partner;
};

const movement = (
  item: ResolvedItem,
  quantity: number,
  from: Types.ObjectId | null,
  to: Types.ObjectId | null,
  extra: { date: Date; type: "transfer" | "return" | "adjustment"; displayId: Types.ObjectId; reason?: string; userName?: string },
) => ({
  date: extra.date,
  type: extra.type,
  productId: item.productId,
  variantId: item.variantId,
  productName: item.productName,
  variantName: item.variantName,
  quantity,
  fromLocationId: from,
  toLocationId: to,
  unitCost: item.unitCost,
  reason: extra.reason,
  origin: { kind: "display" as const, id: extra.displayId },
  userName: extra.userName,
});

class DisplayController implements IDisplayController {
  /**
   * Expositores com o parceiro atual e as peças de cada cor que estão neles,
   * a custo (custo médio) e a preço de venda. `?all=true` inclui os arquivados.
   */
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      await ensureOwnPartner();
      const filter = req.query.all === "true" ? {} : { archived: { $ne: true } };
      const [displayList, partnerList, balances, costs, productList] = await Promise.all([
        displays.find(filter).sort({ name: 1 }),
        partners.find(),
        listBalances(),
        averageCosts(),
        products.find({}, { name: 1, variants: 1, unitCost: 1, suggestedPrice: 1, partnerPrice: 1 }),
      ]);
      const variantInfo = new Map(
        productList.flatMap((product) =>
          product.variants.map((variant) => [
            String((variant as { _id?: unknown })._id),
            { product, variantName: variant.name },
          ]),
        ),
      );

      res.status(200).json(
        displayList.map((display) => {
          const partner = partnerList.find((item) => item._id.equals(display.partnerId));
          const stock = balances
            .filter((row) => row.locationId.equals(display.locationId) && row.quantity > 0)
            .map((row) => {
              const info = variantInfo.get(String(row.variantId));
              const unitCost = costs.get(String(row.variantId)) ?? info?.product.unitCost ?? 0;

              return {
                productId: String(row.productId),
                variantId: String(row.variantId),
                productName: info?.product.name ?? "Produto removido",
                variantName: info?.variantName ?? "",
                quantity: row.quantity,
                unitCost,
                unitPrice: info?.product.suggestedPrice ?? 0,
                partnerPrice: partnerShelfPrice(info?.product),
                consignmentPrice: partnerConsignmentPrice(partnerShelfPrice(info?.product), partner?.storeSharePct),
              };
            });

          return {
            ...display.toJSON(),
            partnerName: partner?.name ?? "",
            partnerOwn: partner?.own ?? false,
            partnerSharePct: partner?.own ? 0 : (partner?.storeSharePct ?? 30),
            stock: lodash.sortBy(stock, ["productName", "variantName"]),
            pieces: lodash.sumBy(stock, "quantity"),
            costValue: round2(lodash.sumBy(stock, (row) => row.quantity * row.unitCost)),
            saleValue: round2(lodash.sumBy(stock, (row) => row.quantity * row.unitPrice)),
          };
        }),
      );
    } catch (error) {
      handleError(res, error, "Erro ao listar expositores");
    }
  };

  /** Contagens e movimentos do expositor, mais recentes primeiro. */
  history = async (req: Request, res: Response): Promise<void> => {
    try {
      const display = await loadDisplay(req.params.id);
      const [counts, movements] = await Promise.all([
        displayCounts.find({ displayId: display._id }).sort({ date: -1, createdAt: -1 }).limit(50),
        stockMovements
          .find({ $or: [{ toLocationId: display.locationId }, { fromLocationId: display.locationId }] })
          .sort({ createdAt: -1 })
          .limit(300),
      ]);

      res.status(200).json({ counts, movements });
    } catch (error) {
      handleError(res, error, "Erro ao buscar o histórico do expositor");
    }
  };

  /** Cadastra o expositor com um local de estoque próprio. Sem parceiro, fica com a Matriz. */
  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const name = String(body.name ?? "").trim();
      if (!name) {
        throw new BadRequestError("Informe o nome do expositor.");
      }

      const result = await inTransaction(async (session) => {
        const partner = body.partnerId ? await loadPartner(body.partnerId, session) : await ensureOwnPartner(session);
        if (partner.archived) {
          throw new BadRequestError("Esse parceiro está arquivado.");
        }
        const displayId = new Types.ObjectId();
        const [location] = await locations.create([{ name, type: "display", main: false, displayId }], { session });
        const [display] = await displays.create(
          [
            {
              _id: displayId,
              name,
              partnerId: partner._id,
              locationId: location._id,
              photoUrl: typeof body.photoUrl === "string" ? body.photoUrl : "",
              notes: typeof body.notes === "string" ? body.notes : "",
              assignments: [{ partnerId: partner._id, partnerName: partner.name, startedAt: new Date() }],
            },
          ],
          { session },
        );

        return display;
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao cadastrar expositor");
    }
  };

  /** Nome, foto e observações. O parceiro muda por "Mudar de parceiro". */
  put = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const result = await inTransaction(async (session) => {
        const display = await loadDisplay(req.params.id, session);
        if (body.name !== undefined) {
          const name = String(body.name).trim();
          if (!name) {
            throw new BadRequestError("Informe o nome do expositor.");
          }
          display.name = name;
          await locations.updateOne({ _id: display.locationId }, { name }, { session });
        }
        if (typeof body.photoUrl === "string") {
          display.photoUrl = body.photoUrl;
        }
        if (typeof body.notes === "string") {
          display.notes = body.notes;
        }

        return display.save({ session });
      });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao salvar expositor");
    }
  };

  /**
   * Sem histórico, exclui o expositor e o local. Com histórico, arquiva (só
   * se estiver vazio, para nenhuma peça sumir do estoque).
   */
  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await inTransaction(async (session) => {
        const display = await loadDisplay(req.params.id, session);
        const used = await stockMovements
          .exists({ $or: [{ toLocationId: display.locationId }, { fromLocationId: display.locationId }] })
          .session(session);
        if (!used) {
          await locations.deleteOne({ _id: display.locationId }, { session });
          await display.deleteOne({ session });

          return { deleted: true, archived: false };
        }
        const pieces = lodash.sumBy(await stockAt(display.locationId, session), "quantity");
        if (pieces > 0) {
          throw new BadRequestError(`O expositor ainda tem ${pieces} peça(s). Remova as peças antes de arquivar.`);
        }
        display.archived = true;
        await display.save({ session });

        return { deleted: false, archived: true };
      });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao excluir expositor");
    }
  };

  /**
   * Adicionar, remover ou trocar peças numa operação só: `remove` volta do
   * expositor para a Matriz e `add` vai da Matriz para o expositor. Se faltar
   * peça na Matriz, responde 409; com `confirmMissingStock`, registra antes um
   * ajuste de entrada na Matriz.
   */
  stock = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const add = cleanMoveRows(body.add);
      const remove = cleanMoveRows(body.remove);
      if (!add.length && !remove.length) {
        throw new BadRequestError("Informe as peças para adicionar ou remover.");
      }
      const date = parseDate(body.date, "Data") ?? new Date();
      const reason = String(body.reason ?? "").trim() || undefined;
      const userName = req.user?.name;

      const result = await inTransaction(async (session) => {
        const display = await loadDisplay(req.params.id, session);
        if (display.archived) {
          throw new BadRequestError("Esse expositor está arquivado.");
        }
        const { mainUnit } = await ensureDefaultLocations(session);
        const addItems = await resolveItems(add, session, { allowArchived: false });
        const removeItems = await resolveItems(remove, session, { allowArchived: true });
        const extra = { date, displayId: display._id, reason, userName };

        // As peças que voltam já entram na Matriz antes de conferir o que sai dela.
        const returned = removeItems.length
          ? await recordMovements(
            removeItems.map((item) => movement(item, item.quantity, display.locationId, mainUnit._id, { ...extra, type: "return" })),
            session,
          )
          : [];

        const missing = [];
        for (const item of addItems) {
          const available = await balanceOf(item.variantId, mainUnit._id, session);
          if (item.quantity > available) {
            missing.push({ item, available, needed: item.quantity });
          }
        }
        if (missing.length && body.confirmMissingStock !== true) {
          const list = missing.map((row) => `${row.item.productName} ${row.item.variantName} (há ${row.available}, vão ${row.needed})`).join("; ");
          throw new ConflictError(`Sem peças suficientes no estoque da Matriz: ${list}.`, {
            missing: missing.map((row) => ({
              productName: row.item.productName,
              variantName: row.item.variantName,
              available: row.available,
              needed: row.needed,
            })),
          });
        }
        const adjustments = missing.length
          ? await recordMovements(
            missing.map((row) =>
              movement(row.item, row.needed - Math.max(row.available, 0), null, mainUnit._id, {
                ...extra,
                type: "adjustment",
                reason: String(body.missingStockReason ?? "").trim() || MISSING_STOCK_REASON,
              }),
            ),
            session,
          )
          : [];
        const sent = addItems.length
          ? await recordMovements(
            addItems.map((item) => movement(item, item.quantity, mainUnit._id, display.locationId, { ...extra, type: "transfer" })),
            session,
          )
          : [];

        return { added: lodash.sumBy(sent, "quantity"), removed: lodash.sumBy(returned, "quantity"), adjusted: adjustments.length };
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao movimentar o expositor");
    }
  };

  /** Passa peças deste expositor para outro. */
  transfer = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const rows = cleanMoveRows(body.items);
      if (!rows.length) {
        throw new BadRequestError("Informe as peças para transferir.");
      }
      const date = parseDate(body.date, "Data") ?? new Date();

      const result = await inTransaction(async (session) => {
        const source = await loadDisplay(req.params.id, session);
        const target = await loadDisplay(body.toDisplayId, session);
        if (source._id.equals(target._id)) {
          throw new BadRequestError("Escolha outro expositor de destino.");
        }
        if (target.archived) {
          throw new BadRequestError("O expositor de destino está arquivado.");
        }
        const items = await resolveItems(rows, session, { allowArchived: true });

        return recordMovements(
          items.map((item) =>
            movement(item, item.quantity, source.locationId, target.locationId, {
              date,
              type: "transfer",
              displayId: source._id,
              reason: `Transferência para ${target.name}`,
              userName: req.user?.name,
            }),
          ),
          session,
        );
      });

      res.status(201).json({ transferred: lodash.sumBy(result, "quantity") });
    } catch (error) {
      handleError(res, error, "Erro ao transferir peças");
    }
  };

  /**
   * Muda o expositor (com as peças) de parceiro. Com peças dentro, exige uma
   * contagem das últimas 24 h: responde 409 com `needsCount`.
   */
  assign = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await inTransaction(async (session) => {
        const display = await loadDisplay(req.params.id, session);
        const partner = await loadPartner(req.body?.partnerId, session);
        if (partner.archived) {
          throw new BadRequestError("Esse parceiro está arquivado.");
        }
        if (display.partnerId.equals(partner._id)) {
          throw new BadRequestError(`O expositor já está com ${partner.name}.`);
        }
        const pieces = lodash.sumBy(await stockAt(display.locationId, session), "quantity");
        if (needsCountBeforeMove(pieces, display.lastCountAt)) {
          throw new ConflictError(
            `Conte o expositor antes de mudar de parceiro: ele tem ${pieces} peça(s), e o que foi vendido até agora precisa ficar com o parceiro atual.`,
            { needsCount: true, pieces },
          );
        }

        const now = new Date();
        const current = display.assignments[display.assignments.length - 1];
        if (current && !current.endedAt) {
          current.endedAt = now;
        }
        display.assignments.push({ partnerId: partner._id, partnerName: partner.name, startedAt: now, endedAt: null });
        display.partnerId = partner._id;

        return display.save({ session });
      });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao mudar o expositor de parceiro");
    }
  };

  /**
   * Contagem: para cada cor, quantas peças sobraram. O que faltou vira uma
   * venda saindo do expositor: direta (preço de venda) se o parceiro é a
   * Matriz, consignada (repasse por peça) se é um parceiro externo.
   */
  count = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body ?? {};
      const date = parseDate(body.date, "Data da contagem") ?? new Date();
      const userName = req.user?.name;

      const result = await inTransaction(async (session) => {
        const display = await loadDisplay(req.params.id, session);
        const partner = await loadPartner(display.partnerId, session);
        const stock = await stockAt(display.locationId, session);
        if (!stock.length) {
          throw new BadRequestError("O expositor está vazio: não há o que contar.");
        }
        const productList = await products.find({ _id: { $in: stock.map((line) => line.productId) } }).session(session);
        const priceOf = (line: (typeof stock)[number]) => {
          const product = productList.find((item) => item._id.equals(line.productId));

          return partner.own ? (product?.suggestedPrice ?? 0) : partnerShelfPrice(product);
        };
        // Na Matriz fica tudo; no parceiro, o preço que ele cobrou menos a parte dele.
        const storeSharePct = partner.own ? 0 : (partner.storeSharePct ?? 30);
        const lines = countLines(stock, Array.isArray(body.lines) ? body.lines : [], priceOf, 100 - storeSharePct);

        const countId = new Types.ObjectId();
        const sold = lines.filter((line) => line.sold > 0);
        const sale = sold.length
          ? await writeSale(
            {
              date,
              channel: partner.own ? "direct" : "consignment",
              locationId: display.locationId,
              items: await resolveItems(
                sold.map((line) => ({ productId: line.line.productId, variantId: line.line.variantId, quantity: line.sold, unitPrice: line.unitPrice })),
                session,
                { allowArchived: true },
              ),
              fees: partner.own ? cleanFees(body.fees) : [],
              paymentMethod: partner.own && PAYMENT_METHODS.includes(body.paymentMethod) ? (body.paymentMethod as PaymentMethod) : null,
              customer: partner.own ? "" : partner.name,
              notes: typeof body.notes === "string" ? body.notes : "",
              userName,
              partnerId: partner._id,
              partnerName: partner.name,
              displayId: display._id,
              displayName: display.name,
              displayCountId: countId,
            },
            session,
          )
          : null;

        const [count] = await displayCounts.create(
          [
            {
              _id: countId,
              date,
              displayId: display._id,
              displayName: display.name,
              partnerId: partner._id,
              partnerName: partner.name,
              own: partner.own,
              storeSharePct,
              lines: lines.map((line) => ({
                productId: line.line.productId,
                variantId: line.line.variantId,
                productName: line.line.productName,
                variantName: line.line.variantName,
                expected: line.expected,
                remaining: line.remaining,
                sold: line.sold,
                shelfPrice: line.shelfPrice,
                unitPrice: line.unitPrice,
              })),
              saleId: sale?._id ?? null,
              notes: typeof body.notes === "string" ? body.notes : "",
              userName,
            },
          ],
          { session },
        );
        display.lastCountAt = new Date();
        await display.save({ session });

        return { count, sale, sold: soldPieces(lines) };
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao registrar a contagem");
    }
  };
}

export default new DisplayController();
