import type { Request, Response } from "express";
import prints from "../models/Print";
import supplies from "../models/Supply";
import { supplyPayback } from "../services/payback";
import {
  BadRequestError,
  handleError,
  NotFoundError,
  withoutMetaFields,
} from "../utils/handleError";
import { parseDate } from "../utils/dates";

interface ISupplyController {
  findAll(req: Request, res: Response): Promise<void>;
  findById(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  restock(req: Request, res: Response): Promise<void>;
  update(req: Request, res: Response): Promise<void>;
  delete(req: Request, res: Response): Promise<void>;
}

class SupplyController implements ISupplyController {
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      const filter =
        req.query.all === "true" ? {} : { archived: { $ne: true } };
      const [result, done] = await Promise.all([
        supplies.find(filter).sort({ archived: 1, category: 1, name: 1 }),
        prints.find({ status: "concluida", "supplies.0": { $exists: true } }, "supplies").lean(),
      ]);

      // Junta a cada material quanto já foi usado e cobrado nas peças.
      res.status(200).json(result.map((item) => ({ ...item.toJSON(), payback: supplyPayback(item, done) })));
    } catch (error) {
      handleError(res, error, "Erro ao listar materiais");
    }
  };

  findById = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await supplies.findById(req.params.id);
      if (!result) {
        throw new NotFoundError("Material não encontrado.");
      }

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao buscar material");
    }
  };

  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = withoutMetaFields(req.body);
      if (body.quantityRemaining === "" || body.quantityRemaining == null) {
        body.quantityRemaining = body.quantityPurchased;
      }
      // O cadastro é a primeira compra do histórico.
      const purchaseDate = parseDate(body.purchaseDate, "Data da compra") ?? new Date();
      const result = await supplies.create({
        ...body,
        paidOffAt: body.paidOff ? new Date() : null,
        purchaseDate,
        purchases: [
          {
            date: purchaseDate,
            quantity: Number(body.quantityPurchased) || 0,
            price: Number(body.pricePaid) || 0,
          },
        ],
      });
      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao cadastrar material");
    }
  };

  restock = async (req: Request, res: Response): Promise<void> => {
    try {
      const quantity = Number(req.body?.quantity) || 0;
      const price = Number(req.body?.price) || 0;
      if (quantity <= 0) {
        throw new BadRequestError("Quantidade deve ser maior que zero.");
      }
      const date = parseDate(req.body?.date, "Data da compra") ?? new Date();

      // Soma nos totais (custo médio) e registra a compra no histórico.
      const result = await supplies.findByIdAndUpdate(
        req.params.id,
        {
          $inc: {
            quantityPurchased: quantity,
            quantityRemaining: quantity,
            pricePaid: price,
          },
          $push: { purchases: { date, quantity, price } },
        },
        { new: true },
      );
      if (!result) {
        throw new NotFoundError("Material não encontrado.");
      }
      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao repor material");
    }
  };

  update = async (req: Request, res: Response): Promise<void> => {
    try {
      const data = withoutMetaFields(req.body) as Record<string, unknown>;
      // "Se pagou": guarda o dia em que foi marcado.
      if ("paidOff" in data) {
        data.paidOffAt = data.paidOff ? (data.paidOffAt ?? new Date()) : null;
      }
      const result = await supplies.findByIdAndUpdate(
        req.params.id,
        { $set: data },
        { new: true, runValidators: true },
      );
      if (!result) {
        throw new NotFoundError("Material não encontrado.");
      }
      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao atualizar material");
    }
  };

  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await supplies.findByIdAndDelete(req.params.id);
      if (!result) {
        throw new NotFoundError("Material não encontrado.");
      }
      res.status(200).json({ message: "Material removido com sucesso." });
    } catch (error) {
      handleError(res, error, "Erro ao remover material");
    }
  };
}

export default new SupplyController();
