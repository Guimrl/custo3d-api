import type { Request, Response } from "express";
import equipment from "../models/Equipment";
import prints from "../models/Print";
import { equipmentPayback } from "../services/payback";
import {
  handleError,
  NotFoundError,
  withoutMetaFields,
} from "../utils/handleError";

interface IEquipmentController {
  findAll(req: Request, res: Response): Promise<void>;
  findById(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  update(req: Request, res: Response): Promise<void>;
  delete(req: Request, res: Response): Promise<void>;
}

/**
 * Placa padrão: só uma por vez. A primeira placa cadastrada já vira a padrão;
 * marcar outra tira a marcação das demais.
 */
const settleDefaultPlate = async (saved: { _id: unknown; type?: string; isDefault?: boolean } | null) => {
  if (!saved || saved.type !== "plate") {
    return;
  }
  if (saved.isDefault) {
    await equipment.updateMany({ type: "plate", _id: { $ne: saved._id } }, { $set: { isDefault: false } });
  } else if (!(await equipment.exists({ type: "plate", isDefault: true }))) {
    await equipment.updateOne({ _id: saved._id }, { $set: { isDefault: true } });
  }
};

/** Data de quando se pagou: hoje ao marcar, limpa ao desmarcar. */
const withPaidOffDate = (body: Record<string, unknown>) => {
  const data = withoutMetaFields(body) as Record<string, unknown>;
  if ("paidOff" in data) {
    data.paidOffAt = data.paidOff ? (data.paidOffAt ?? new Date()) : null;
  }

  return data;
};

class EquipmentController implements IEquipmentController {
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      const [result, done] = await Promise.all([
        equipment.find().sort({ type: -1, name: 1 }),
        prints.find({ status: "concluida" }, "printerId dryerId plateId printHours dryHours result").lean(),
      ]);

      // Junta a cada equipamento quanto do valor já foi cobrado nas peças.
      res.status(200).json(result.map((item) => ({ ...item.toJSON(), payback: equipmentPayback(item, done) })));
    } catch (error) {
      handleError(res, error, "Erro ao listar equipamentos");
    }
  };

  findById = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await equipment.findById(req.params.id);
      if (!result) {
        throw new NotFoundError("Equipamento não encontrado.");
      }
      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao buscar equipamento");
    }
  };

  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const created = await equipment.create(withPaidOffDate(req.body));
      await settleDefaultPlate(created);
      res.status(201).json(await equipment.findById(created._id));
    } catch (error) {
      handleError(res, error, "Erro ao cadastrar equipamento");
    }
  };

  update = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await equipment.findByIdAndUpdate(
        req.params.id,
        { $set: withPaidOffDate(req.body) },
        { new: true, runValidators: true },
      );
      if (!result) {
        throw new NotFoundError("Equipamento não encontrado.");
      }
      await settleDefaultPlate(result);
      res.status(200).json(await equipment.findById(result._id));
    } catch (error) {
      handleError(res, error, "Erro ao atualizar equipamento");
    }
  };

  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await equipment.findByIdAndDelete(req.params.id);
      if (!result) {
        throw new NotFoundError("Equipamento não encontrado.");
      }
      res.status(200).json({ message: "Equipamento removido com sucesso." });
    } catch (error) {
      handleError(res, error, "Erro ao remover equipamento");
    }
  };
}

export default new EquipmentController();
