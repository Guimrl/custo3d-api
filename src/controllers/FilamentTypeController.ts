import type { Request, Response } from "express";
import filamentTypes, { ensureFilamentTypes } from "../models/FilamentType";
import {
  BadRequestError,
  handleError,
  isDuplicateKeyError,
  NotFoundError,
  withoutMetaFields,
} from "../utils/handleError";

const handleTypeError = (res: Response, error: unknown, context: string) => {
  handleError(
    res,
    isDuplicateKeyError(error) ? new BadRequestError("Já existe um tipo de filamento com esse nome.") : error,
    context,
  );
};

/** Campos aceitos: nome, consumo (%) e temperaturas (vazio = sem valor). */
const parseBody = (body: Record<string, unknown>) => {
  const data = withoutMetaFields(body) as Record<string, unknown>;
  const optional = (value: unknown) => (value === "" || value === null || value === undefined ? null : Number(value));
  if ("energyPct" in data) {
    const energyPct = Number(data.energyPct);
    if (!Number.isFinite(energyPct) || energyPct <= 0) {
      throw new BadRequestError("Informe o consumo em % (PLA = 100%).");
    }
    data.energyPct = energyPct;
  }
  for (const field of ["nozzleTemp", "bedTemp"]) {
    if (field in data) {
      data[field] = optional(data[field]);
    }
  }

  return data;
};

class FilamentTypeController {
  findAll = async (_req: Request, res: Response): Promise<void> => {
    try {
      await ensureFilamentTypes();
      const result = await filamentTypes.find().collation({ locale: "pt", strength: 2 }).sort({ name: 1 });
      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao listar tipos de filamento");
    }
  };

  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await filamentTypes.create(parseBody(req.body ?? {}));
      res.status(201).json(result);
    } catch (error) {
      handleTypeError(res, error, "Erro ao cadastrar tipo de filamento");
    }
  };

  update = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await filamentTypes.findByIdAndUpdate(
        req.params.id,
        { $set: parseBody(req.body ?? {}) },
        { new: true, runValidators: true },
      );
      if (!result) {
        throw new NotFoundError("Tipo de filamento não encontrado.");
      }
      res.status(200).json(result);
    } catch (error) {
      handleTypeError(res, error, "Erro ao atualizar tipo de filamento");
    }
  };

  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await filamentTypes.findByIdAndDelete(req.params.id);
      if (!result) {
        throw new NotFoundError("Tipo de filamento não encontrado.");
      }
      res.status(200).json({ message: "Tipo de filamento removido." });
    } catch (error) {
      handleError(res, error, "Erro ao remover tipo de filamento");
    }
  };
}

export default new FilamentTypeController();
