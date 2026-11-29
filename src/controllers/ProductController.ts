import type { Request, Response } from "express";
import { Types } from "mongoose";
import products from "../models/Product";
import prints from "../models/Print";
import stockMovements from "../models/StockMovement";
import { totalsByVariant } from "../services/inventory";
import { round2 } from "../services/calc";
import {
  cleanVariants,
  colorsFromFilaments,
  defaultConsignmentPrice,
  DEFAULT_VARIANT_NAME,
} from "../services/products";
import {
  BadRequestError,
  handleError,
  NotFoundError,
  withoutMetaFields,
} from "../utils/handleError";

interface IProductController {
  findAll(req: Request, res: Response): Promise<void>;
  findById(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  fromPrint(req: Request, res: Response): Promise<void>;
  update(req: Request, res: Response): Promise<void>;
  delete(req: Request, res: Response): Promise<void>;
}

/**
 * Corpo pronto para gravar: limpa as cores e, sem repasse informado, usa o
 * padrão (70% do preço). Atualizações parciais (ex.: só `archived`) passam direto.
 */
const parseBody = (body: unknown, isNew: boolean) => {
  const data = withoutMetaFields(body);
  delete data.sourcePrintId; // só a rota "transformar impressão" define a origem

  if (isNew || "variants" in data) {
    data.variants = cleanVariants(data.variants);
  }

  if ("suggestedPrice" in data && !Number(data.consignmentPrice)) {
    data.consignmentPrice = defaultConsignmentPrice(data.suggestedPrice);
  }

  return data;
};

/**
 * Cor com estoque não some do cadastro: remover exige que ela nunca tenha tido
 * movimento, e arquivar exige saldo zero em todos os locais.
 */
const guardVariantChanges = async (productId: string, variants: { _id?: unknown; name: string; archived?: boolean }[]) => {
  const current = await products.findById(productId);
  if (!current) {
    return;
  }
  const totals = await totalsByVariant(current._id);

  for (const old of current.variants) {
    const oldId = String((old as { _id?: unknown })._id);
    const updated = variants.find((variant) => String(variant._id) === oldId);
    const quantity = totals.get(oldId) ?? 0;

    if (!updated) {
      const hasHistory = await stockMovements.exists({ variantId: (old as { _id?: unknown })._id });
      if (hasHistory) {
        throw new BadRequestError(`A cor "${old.name}" tem movimentos de estoque. Arquive em vez de remover.`);
      }
    } else if (updated.archived && !old.archived && quantity > 0) {
      throw new BadRequestError(`A cor "${old.name}" ainda tem ${quantity} peça(s) em estoque. Zere o estoque antes de arquivar.`);
    }
  }
};

class ProductController implements IProductController {
  /** Ativos por padrão; `?all=true` inclui os arquivados. */
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      const filter = req.query?.all === "true" ? {} : { archived: { $ne: true } };
      const result = await products
        .find(filter)
        .collation({ locale: "pt", strength: 2 })
        .sort({ archived: 1, collectionName: 1, name: 1 });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao listar produtos");
    }
  };

  findById = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await products.findById(req.params.id);
      if (!result) {
        throw new NotFoundError("Produto não encontrado.");
      }

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao buscar produto");
    }
  };

  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await products.create(parseBody(req.body, true));

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao cadastrar produto");
    }
  };

  /**
   * "Transformar em produto": cria o produto a partir de uma impressão, com o
   * nome, a foto, o custo por peça, o preço escolhido (ou o Ideal) e as cores
   * dos filamentos como cor inicial.
   */
  fromPrint = async (req: Request, res: Response): Promise<void> => {
    try {
      const print = await prints.findById(req.params.printId);
      if (!print) {
        throw new NotFoundError("Impressão não encontrada.");
      }

      const existing = await products.findOne({ sourcePrintId: print._id });
      if (existing) {
        throw new BadRequestError(`Essa impressão já virou o produto "${existing.name}".`);
      }

      const idealPrice = print.result?.pricing?.find((tier) => tier.key === "ideal")?.price ?? 0;
      const suggestedPrice = round2(print.salePrice || idealPrice);
      const colors = colorsFromFilaments(print.filaments);

      const result = await products.create({
        name: print.name,
        photoUrl: print.photoUrl,
        unitCost: round2(print.result?.unitCost ?? 0),
        suggestedPrice,
        consignmentPrice: defaultConsignmentPrice(suggestedPrice),
        sourcePrintId: print._id,
        variants: cleanVariants([{ name: DEFAULT_VARIANT_NAME, colors, colorMode: "stripes" }]),
      });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao transformar impressão em produto");
    }
  };

  update = async (req: Request, res: Response): Promise<void> => {
    try {
      const data = parseBody(req.body, false);
      if (Array.isArray(data.variants)) {
        await guardVariantChanges(String(req.params.id), data.variants);
      }
      const result = await products.findByIdAndUpdate(
        req.params.id,
        { $set: data },
        { new: true, runValidators: true },
      );
      if (!result) {
        throw new NotFoundError("Produto não encontrado.");
      }

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao atualizar produto");
    }
  };

  /** Só exclui produto sem nenhum movimento de estoque; com histórico, arquive. */
  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      if (Types.ObjectId.isValid(String(req.params.id)) && (await stockMovements.exists({ productId: req.params.id }))) {
        throw new BadRequestError("Esse produto tem movimentos de estoque. Arquive em vez de excluir.");
      }
      const result = await products.findByIdAndDelete(req.params.id);
      if (!result) {
        throw new NotFoundError("Produto não encontrado.");
      }

      res.status(200).json({ message: "Produto removido com sucesso." });
    } catch (error) {
      handleError(res, error, "Erro ao remover produto");
    }
  };
}

export default new ProductController();
