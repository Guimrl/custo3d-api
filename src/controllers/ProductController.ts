import type { Request, Response } from "express";
import { Types } from "mongoose";
import products from "../models/Product";
import prints from "../models/Print";
import stockMovements from "../models/StockMovement";
import { averageCost, balanceOf, ensureDefaultLocations, recordMovements, totalsByVariant } from "../services/inventory";
import { inTransaction } from "../utils/transaction";
import type { ClientSession } from "mongoose";
import { round2 } from "../services/calc";
import { cleanComponents } from "../services/combos";
import {
  cleanInitialStock,
  cleanStockTargets,
  stockDifference,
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
  delete data.initialStock; // vira movimento de estoque, não campo do produto
  delete data.stockTargets;

  // O tipo (produto ou combo) só se escolhe ao criar.
  if (isNew) {
    data.kind = data.kind === "combo" ? "combo" : "simple";
  } else {
    delete data.kind;
  }
  if (isNew && data.kind === "combo") {
    // Combo não tem cor própria nem estoque: fica só com a "Padrão", interna.
    data.variants = cleanVariants([]);
    data.components = cleanComponents(data.components);
  } else if (isNew) {
    delete data.components;
  }
  // Na edição, os itens só são conferidos se o produto for mesmo um combo (ver update).

  if ((isNew && data.kind !== "combo") || (!isNew && "variants" in data)) {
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

/**
 * Confere os itens do combo (produtos que existem, não são combos, cor do
 * próprio produto e ativa) e devolve o custo de referência do combo: a soma
 * do custo de cada item × quantidade.
 */
const checkComponents = async (components: { productId: Types.ObjectId; variantId: Types.ObjectId | null; quantity: number }[], selfId?: string) => {
  const list = await products.find({ _id: { $in: components.map((component) => component.productId) } });
  let cost = 0;
  for (const component of components) {
    const product = list.find((item) => item._id.equals(component.productId));
    if (!product) {
      throw new BadRequestError("Um item do combo não existe mais.");
    }
    if (selfId && product._id.equals(selfId)) {
      throw new BadRequestError("O combo não pode conter ele mesmo.");
    }
    if (product.kind === "combo") {
      throw new BadRequestError(`"${product.name}" é um combo: combo dentro de combo não é aceito.`);
    }
    if (product.archived) {
      throw new BadRequestError(`"${product.name}" está arquivado.`);
    }
    if (component.variantId) {
      const variant = product.variants.find((item) => String((item as { _id?: unknown })._id) === String(component.variantId));
      if (!variant || variant.archived) {
        throw new BadRequestError(`A cor escolhida para "${product.name}" não existe ou está arquivada.`);
      }
    }
    cost += (product.unitCost ?? 0) * component.quantity;
  }

  return round2(cost);
};

/** Motivo do ajuste de entrada das peças informadas no cadastro. */
const INITIAL_STOCK_REASON = "Estoque informado no cadastro do produto";

/**
 * Peças que já existem, informadas no cadastro: entram no estoque da Matriz
 * como ajuste de entrada, pelo custo do produto. Só para cor nova (sem
 * histórico); depois disso, quantidade muda por ajuste ou produção.
 */
const recordInitialStock = async (
  product: InstanceType<typeof products>,
  rows: { name: string; quantity: number }[],
  newVariantNames: Set<string>,
  session: ClientSession,
  userName?: string,
) => {
  const movements = rows.map((row) => {
    const variant = product.variants.find((item) => item.name.toLowerCase() === row.name.toLowerCase());
    if (!variant || !newVariantNames.has(variant.name.toLowerCase())) {
      throw new BadRequestError(`Quantidade inicial só vale para cor nova. Para "${row.name}", use Ajustar estoque.`);
    }

    return row.quantity ? { variant, quantity: row.quantity } : null;
  }).filter((row) => row !== null);
  if (!movements.length) {
    return;
  }
  const { mainUnit } = await ensureDefaultLocations(session);
  await recordMovements(
    movements.map(({ variant, quantity }) => ({
      date: new Date(),
      type: "adjustment" as const,
      productId: product._id,
      variantId: (variant as unknown as { _id: Types.ObjectId })._id,
      productName: product.name,
      variantName: variant.name,
      quantity,
      fromLocationId: null,
      toLocationId: mainUnit._id,
      unitCost: product.unitCost ?? 0,
      reason: INITIAL_STOCK_REASON,
      origin: { kind: "manual" as const, id: null },
      userName,
    })),
    session,
  );
};

/**
 * Quantidade de cada cor no estoque da Matriz informada no cadastro (nova ou
 * já existente): grava o ajuste de entrada ou de saída que leva o saldo até
 * ela, com o motivo "de X para Y". O histórico fica em Movimentos.
 */
const recordStockTargets = async (
  product: InstanceType<typeof products>,
  targets: { name: string; quantity: number }[],
  session: ClientSession,
  userName?: string,
) => {
  if (!targets.length) {
    return;
  }
  const { mainUnit } = await ensureDefaultLocations(session);
  const movements = [];
  // Um por vez: dentro da transação, a sessão não aceita leituras em paralelo.
  for (const target of targets) {
    const variant = product.variants.find((item) => item.name.toLowerCase() === target.name.toLowerCase());
    if (!variant) {
      throw new BadRequestError(`A cor "${target.name}" não existe no produto.`);
    }
    const variantId = (variant as unknown as { _id: Types.ObjectId })._id;
    const current = await balanceOf(variantId, mainUnit._id, session);
    const difference = stockDifference(current, target.quantity);
    if (!difference) {
      continue;
    }
    movements.push({
      date: new Date(),
      type: "adjustment" as const,
      productId: product._id,
      variantId,
      productName: product.name,
      variantName: variant.name,
      quantity: Math.abs(difference),
      fromLocationId: difference < 0 ? mainUnit._id : null,
      toLocationId: difference > 0 ? mainUnit._id : null,
      unitCost: (await averageCost(variantId, session)) ?? product.unitCost ?? 0,
      reason: `Quantidade ajustada no cadastro do produto (de ${current} para ${target.quantity})`,
      origin: { kind: "manual" as const, id: null },
      userName,
    });
  }
  if (movements.length) {
    await recordMovements(movements, session);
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
      const initialStock = cleanInitialStock(req.body?.initialStock);
      const data = parseBody(req.body, true);
      if (data.kind === "combo") {
        data.unitCost = await checkComponents(data.components as Parameters<typeof checkComponents>[0]);
      }
      const result = await inTransaction(async (session) => {
        const [product] = await products.create([data], { session });
        if (product.kind === "combo") {
          return product;
        }
        await recordInitialStock(
          product,
          initialStock,
          new Set(product.variants.map((variant) => variant.name.toLowerCase())),
          session,
          req.user?.name,
        );
        await recordStockTargets(product, cleanStockTargets(req.body?.stockTargets), session, req.user?.name);

        return product;
      });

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
      const initialStock = cleanInitialStock(req.body?.initialStock);
      const data = parseBody(req.body, false);
      const current = await products.findById(req.params.id, { kind: 1 });
      if (current?.kind === "combo") {
        // Combo: as cores e o estoque são dos itens; aqui só muda a receita.
        delete data.variants;
        if ("components" in data) {
          data.components = cleanComponents(data.components);
          data.unitCost = await checkComponents(data.components as Parameters<typeof checkComponents>[0], String(req.params.id));
        }
      } else {
        delete data.components;
      }
      if (Array.isArray(data.variants)) {
        await guardVariantChanges(String(req.params.id), data.variants);
      }
      // Cores novas nesta edição (sem id): só elas aceitam quantidade inicial.
      const newVariantNames = new Set(
        (Array.isArray(data.variants) ? (data.variants as { _id?: unknown; name: string }[]) : [])
          .filter((variant) => !variant._id)
          .map((variant) => variant.name.toLowerCase()),
      );
      const result = await inTransaction(async (session) => {
        const product = await products.findByIdAndUpdate(
          req.params.id,
          { $set: data },
          { new: true, runValidators: true, session },
        );
        if (!product) {
          throw new NotFoundError("Produto não encontrado.");
        }
        if (product.kind === "combo") {
          return product;
        }
        await recordInitialStock(product, initialStock, newVariantNames, session, req.user?.name);
        await recordStockTargets(product, cleanStockTargets(req.body?.stockTargets), session, req.user?.name);

        return product;
      });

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
      const usedIn = Types.ObjectId.isValid(String(req.params.id))
        ? await products.findOne({ kind: "combo", archived: { $ne: true }, "components.productId": req.params.id }, { name: 1 })
        : null;
      if (usedIn) {
        throw new BadRequestError(`Esse produto faz parte do combo "${usedIn.name}". Tire do combo antes de excluir.`);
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
