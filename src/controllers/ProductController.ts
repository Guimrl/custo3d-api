import type { Request, Response } from "express";
import products from "../models/Product";
import prints from "../models/Print";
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
      const result = await products.findByIdAndUpdate(
        req.params.id,
        { $set: parseBody(req.body, false) },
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

  /** Ainda não há estoque nem vendas ligados ao produto, então dá para excluir. */
  delete = async (req: Request, res: Response): Promise<void> => {
    try {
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
