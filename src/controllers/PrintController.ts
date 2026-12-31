import type { Request, Response } from "express";
import { type ClientSession, type HydratedDocument, Types } from "mongoose";
import {
  BadRequestError,
  handleError,
  NotFoundError,
} from "../utils/handleError";
import prints, { PrintDb } from "../models/Print";
import { PrintInput, Spool } from "../types";
import { getSettings } from "../models/Settings";
import equipment from "../models/Equipment";
import spools from "../models/Spools";
import {
  calculateCost,
  combinePlates,
  dominantEnergyPct,
  platesEnergyPct,
  spoolPricePerGram,
  supplyUnitCost,
} from "../services/calc";
import filamentTypes, { ensureFilamentTypes } from "../models/FilamentType";
import supplies from "../models/Supply";
import { applyStock } from "../services/stock";
import { parseDate } from "../utils/dates";
import { inTransaction } from "../utils/transaction";
import products from "../models/Product";
import stockMovements from "../models/StockMovement";
import {
  cleanProducedUnits,
  ensureDefaultLocations,
  productionUnitCost,
  recordMovements,
  reverseMovements,
} from "../services/inventory";

interface IPrintController {
  findAll(req: Request, res: Response): Promise<void>;
  findById(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  complete(req: Request, res: Response): Promise<void>;
  sell(req: Request, res: Response): Promise<void>;
  unsell(req: Request, res: Response): Promise<void>;
  update(req: Request, res: Response): Promise<void>;
  delete(req: Request, res: Response): Promise<void>;
}

const toId = (value: unknown) =>
  typeof value === "string" && Types.ObjectId.isValid(value)
    ? new Types.ObjectId(value)
    : null;

const spoolLabel = (spool: Spool) =>
  [spool.material, spool.materialType, spool.color, spool.brand && `(${spool.brand})`]
    .filter(Boolean)
    .join(" ");

/**
 * Datas da impressão a partir do corpo da requisição:
 * - quotedAt: null quando não veio (quem chama decide: hoje, ao criar; a atual, ao editar);
 * - soldAt: só entra se o campo veio no corpo (null/"" = desmarcar venda),
 *   para que telas que não enviam a data de venda não a apaguem sem querer.
 */
const readDates = (body: PrintInput) => ({
  quotedAt: parseDate(body.quotedAt, "Data do orçamento"),
  ...("soldAt" in body ? { soldAt: parseDate(body.soldAt, "Data da venda") } : {}),
});

const buildPrint = async (
  body: PrintInput,
): Promise<Omit<PrintDb, "stockDeducted" | "quotedAt" | "soldAt" | "productionMovementIds">> => {
  const name = String(body.name ?? "").trim();
  if (!name) {
    throw new BadRequestError("Dê um nome para a peça.");
  }

  const settings = await getSettings();
  const printerId = toId(body.printerId);
  const dryerId = toId(body.dryerId);
  const plateId = toId(body.plateId);
  const nozzleId = toId(body.nozzleId);

  await ensureFilamentTypes();
  const [printer, dryer, plate, nozzle, types] = await Promise.all([
    printerId ? equipment.findById(printerId) : null,
    dryerId ? equipment.findById(dryerId) : null,
    plateId ? equipment.findOne({ _id: plateId, type: "plate" }) : null,
    nozzleId ? equipment.findOne({ _id: nozzleId, type: "nozzle" }) : null,
    filamentTypes.find({}, { name: 1, energyPct: 1 }),
  ]);

  /** Congela os dados dos carretéis e acha o consumo (%) do material que manda na temperatura. */
  const readFilaments = async (rows: PrintInput["filaments"] | undefined) => {
    // Consumo de cada carretel: o dele, se informado; senão, o do tipo de filamento.
    const energyPcts: { grams: number; energyPct: number | null }[] = [];
    const filaments: PrintDb["filaments"] = await Promise.all(
      (rows || []).filter((filament) => filament.spoolId || filament.pricePerGram).map(async (filament) => {
        const spoolId = toId(filament.spoolId);
        const spool = spoolId ? await spools.findById(spoolId) : null;
        if (spool) {
          const type = types.find((item) => item.name.toLowerCase() === String(spool.material ?? "").toLowerCase());
          energyPcts.push({ grams: Number(filament.grams) || 0, energyPct: spool.energyPct || type?.energyPct || null });
        }

        return {
          spoolId,
          label: spool ? spoolLabel(spool) : filament.label,
          colorHex: spool?.colorHex ?? filament.colorHex,
          colors: spool?.colors?.length ? spool.colors : filament.colors,
          colorMode: spool?.colorMode ?? filament.colorMode,
          grams: Number(filament.grams) || 0,
          pricePerGram: spool
            ? spoolPricePerGram(spool)
            : Number(filament.pricePerGram) || 0,
        };
      }),
    );

    return { filaments, energyPct: dominantEnergyPct(energyPcts) };
  };

  // Por placas: o tempo e os filamentos da impressão são a soma das placas.
  const readPlates = await Promise.all(
    (Array.isArray(body.plates) ? body.plates : []).map(async (item) => ({
      name: String(item.name ?? "").trim(),
      hours: Number(item.hours) || 0,
      ...(await readFilaments(item.filaments)),
    })),
  );
  const { printHours, filaments, energyPct } = readPlates.length
    ? { ...combinePlates(readPlates), energyPct: platesEnergyPct(readPlates) }
    : { printHours: Number(body.printHours) || 0, ...(await readFilaments(body.filaments)) };

  const usedSupplies: PrintDb["supplies"] = await Promise.all(
    (body.supplies || [])
      .filter((usedSupply) => usedSupply.supplyId || usedSupply.unitCost)
      .map(async (usedSupply) => {
        const supplyId = toId(usedSupply.supplyId);
        const supply = supplyId ? await supplies.findById(supplyId) : null;

        return {
          supplyId,
          label: supply?.name ?? usedSupply.label,
          unit: supply?.unit ?? usedSupply.unit,
          qty: Number(usedSupply.qty) || 0,
          unitCost: supply
            ? supplyUnitCost(supply)
            : Number(usedSupply.unitCost) || 0,
        };
      }),
  );

  const result = calculateCost({
    settings: settings.toObject(),
    printer,
    dryer,
    plate,
    nozzle,
    energyPct,
    printHours,
    dryHours: body.dryHours,
    laborMinutes: body.laborMinutes,
    quantity: body.quantity,
    extraCost: body.extraCost,
    filaments,
    supplies: usedSupplies,
  });

  return {
    name,
    customer: body.customer,
    notes: body.notes,
    status: body.status === "concluida" ? "concluida" : "orcamento",
    printerId: printer?._id ?? null,
    dryerId: dryer?._id ?? null,
    plateId: plate?._id ?? null,
    nozzleId: nozzle?._id ?? null,
    printHours,
    dryHours: Number(body.dryHours) || 0,
    laborMinutes: Number(body.laborMinutes) || 0,
    quantity: result.quantity,
    extraCost: Number(body.extraCost) || 0,
    salePrice: Number(body.salePrice) || 0,
    deductFilament: body.deductFilament !== false,
    productId: toId(body.productId),
    producedUnits: toId(body.productId) ? cleanProducedUnits(body.producedUnits) : [],
    photoUrl: body.photoUrl,
    filaments,
    plates: readPlates.map((item) => ({ name: item.name, hours: item.hours, filaments: item.filaments })),
    supplies: usedSupplies,
    result,
  };
};

/**
 * O que a baixa (ou o estorno) mexe: sem "descontar filamento", só os outros
 * materiais. O estorno usa a escolha gravada na impressão, então devolve
 * exatamente o que foi tirado.
 */
const stockItemsOf = (print: Pick<PrintDb, "filaments" | "supplies" | "deductFilament">) => ({
  filaments: print.deductFilament === false ? [] : print.filaments,
  supplies: print.supplies,
});

type PrintDocument = HydratedDocument<PrintDb>;

/** Assinatura de uma produção, para saber se algo mudou e precisa refazer os movimentos. */
const productionSignature = (rows: { productId?: unknown; variantId: unknown; quantity: number; unitCost: number }[]) =>
  rows
    .map((row) => `${row.productId}:${row.variantId}:${row.quantity}:${row.unitCost}`)
    .sort()
    .join("|");

/**
 * Mantém o estoque de peças prontas igual ao que a impressão diz: concluída +
 * produto + peças por cor = movimentos de produção na Matriz, com o custo por
 * peça congelado (total do lote ÷ peças). Se o produto, as peças ou o custo
 * mudarem, estorna os movimentos antigos e grava os novos.
 */
const syncProduction = async (print: PrintDocument, session: ClientSession, userName?: string, reason = "Impressão editada") => {
  const wanted = print.status === "concluida" && Boolean(print.productId) && print.producedUnits.length > 0;
  const unitCost = productionUnitCost(print.result?.totalCost ?? 0, print.producedUnits);
  const current = print.productionMovementIds.length
    ? await stockMovements.find({ _id: { $in: print.productionMovementIds } }).session(session)
    : [];
  const desired = wanted
    ? print.producedUnits.map((unit) => ({ productId: print.productId, variantId: unit.variantId, quantity: unit.quantity, unitCost }))
    : [];

  if (productionSignature(current) === productionSignature(desired)) {
    return;
  }

  const oldIds = print.productionMovementIds;
  if (!wanted) {
    await reverseMovements(oldIds, reason, session, userName);
    print.productionMovementIds = [];

    return;
  }

  const product = await products.findById(print.productId).session(session);
  if (!product) {
    throw new BadRequestError("Produto da impressão não encontrado.");
  }
  const { mainUnit } = await ensureDefaultLocations(session);

  const saved = await recordMovements(
    print.producedUnits.map((unit) => {
      const variant = product.variants.find((item) => String((item as { _id?: unknown })._id) === String(unit.variantId));
      if (!variant) {
        throw new BadRequestError(`Uma das cores não pertence ao produto "${product.name}".`);
      }
      if (variant.archived) {
        throw new BadRequestError(`A cor "${variant.name}" está arquivada.`);
      }

      return {
        date: new Date(),
        type: "production" as const,
        productId: product._id,
        variantId: unit.variantId,
        productName: product.name,
        variantName: variant.name,
        quantity: unit.quantity,
        fromLocationId: null,
        toLocationId: mainUnit._id,
        unitCost,
        origin: { kind: "print" as const, id: print._id },
        userName,
      };
    }),
    session,
  );
  // A produção nova entra antes do estorno da antiga: ir de 8 para 6 peças só
  // exige que sobrem 2 na Matriz, não as 8 (algumas podem já ter saído).
  await reverseMovements(oldIds, reason, session, userName);
  print.productionMovementIds = saved.map((movement) => movement._id);
};

class PrintController implements IPrintController {
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      const status =
        typeof req.query.status === "string" ? req.query.status : undefined;
      const result = await prints
        .find(status ? { status } : {})
        .sort({ quotedAt: -1, createdAt: -1 });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao listar impressões");
    }
  };

  findById = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await prints.findById(req.params.id);
      if (!result) {
        throw new NotFoundError("Impressão não encontrada.");
      }

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao buscar impressão");
    }
  };

  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const data = await buildPrint(req.body);
      const { quotedAt, ...dates } = readDates(req.body);

      const result = await inTransaction(async (session) => {
        let warnings: string[] = [];
        let stockDeducted = false;
        if (data.status === "concluida") {
          warnings = await applyStock(stockItemsOf(data), -1, session);
          stockDeducted = true;
        }
        const [print] = await prints.create(
          [{ ...data, ...dates, quotedAt: quotedAt ?? new Date(), stockDeducted }],
          { session },
        );
        await syncProduction(print, session, req.user?.name);
        await print.save({ session });

        return { ...print.toJSON(), warnings };
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao cadastrar impressão");
    }
  };

  complete = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await inTransaction(async (session) => {
        const print = await prints.findById(req.params.id).session(session);
        if (!print) {
          throw new NotFoundError("Impressão não encontrada.");
        }
        const warnings = print.stockDeducted ? [] : await applyStock(stockItemsOf(print), -1, session);
        print.status = "concluida";
        print.stockDeducted = true;
        await syncProduction(print, session, req.user?.name);
        await print.save({ session });

        return { ...print.toJSON(), warnings };
      });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao concluir impressão");
    }
  };

  /** Marca o lote como vendido. Sem data no corpo, usa hoje. */
  sell = async (req: Request, res: Response): Promise<void> => {
    try {
      const soldAt = parseDate(req.body?.soldAt, "Data da venda") ?? new Date();
      const print = await prints.findByIdAndUpdate(
        req.params.id,
        { $set: { soldAt } },
        { new: true },
      );
      if (!print) {
        throw new NotFoundError("Impressão não encontrada.");
      }

      res.status(200).json(print);
    } catch (error) {
      handleError(res, error, "Erro ao marcar venda");
    }
  };

  /** Desfaz a venda (o lote volta a ficar sem data de venda). */
  unsell = async (req: Request, res: Response): Promise<void> => {
    try {
      const print = await prints.findByIdAndUpdate(
        req.params.id,
        { $set: { soldAt: null } },
        { new: true },
      );
      if (!print) {
        throw new NotFoundError("Impressão não encontrada.");
      }

      res.status(200).json(print);
    } catch (error) {
      handleError(res, error, "Erro ao desfazer venda");
    }
  };

  update = async (req: Request, res: Response): Promise<void> => {
    try {
      const data = await buildPrint(req.body);
      const { quotedAt, ...dates } = readDates(req.body);

      const result = await inTransaction(async (session) => {
        const print = await prints.findById(req.params.id).session(session);
        if (!print) {
          throw new NotFoundError("Impressão não encontrada.");
        }

        if (print.stockDeducted) {
          await applyStock(stockItemsOf(print), +1, session);
        }
        let warnings: string[] = [];
        let stockDeducted = false;
        if (data.status === "concluida") {
          warnings = await applyStock(stockItemsOf(data), -1, session);
          stockDeducted = true;
        }
        print.set({
          ...data,
          ...dates,
          quotedAt: quotedAt ?? print.quotedAt,
          stockDeducted,
        });
        await syncProduction(print, session, req.user?.name);
        await print.save({ session });

        return { ...print.toJSON(), warnings };
      });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao atualizar impressão");
    }
  };

  /**
   * Remove a impressão. A produção que ela colocou no estoque é estornada (o
   * histórico fica); se as peças já saíram da Matriz, a exclusão é bloqueada.
   */
  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      await inTransaction(async (session) => {
        const print = await prints.findById(req.params.id).session(session);
        if (!print) {
          throw new NotFoundError("Impressão não encontrada.");
        }
        if (print.stockDeducted && req.query.restoreStock !== "false") {
          await applyStock(stockItemsOf(print), +1, session);
        }
        await reverseMovements(print.productionMovementIds, "Impressão excluída", session, req.user?.name);
        await print.deleteOne({ session });
      });

      res.status(200).json({ message: "Impressão removida com sucesso." });
    } catch (error) {
      handleError(res, error, "Erro ao remover impressão");
    }
  };
}

export default new PrintController();
