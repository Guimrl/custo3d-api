import type { Request, Response } from "express";
import lodash from "lodash";
import displays from "../models/Display";
import partners from "../models/Partner";
import { ensureOwnPartner } from "../services/partners";
import { BadRequestError, handleError, NotFoundError, withoutMetaFields } from "../utils/handleError";

interface IPartnerController {
  findAll(req: Request, res: Response): Promise<void>;
  post(req: Request, res: Response): Promise<void>;
  put(req: Request, res: Response): Promise<void>;
  delete(req: Request, res: Response): Promise<void>;
}

/** Campos que o front pode gravar (own é só da Matriz, criada pela API). */
const EDITABLE = ["name", "contactName", "phone", "email", "document", "address", "storeSharePct", "notes", "archived"];

const cleanBody = (body: unknown) => lodash.pick(withoutMetaFields(body), EDITABLE);

class PartnerController implements IPartnerController {
  /** Parceiros, a Matriz primeiro. `?all=true` inclui os arquivados. */
  findAll = async (req: Request, res: Response): Promise<void> => {
    try {
      await ensureOwnPartner();
      const filter = req.query.all === "true" ? {} : { archived: { $ne: true } };
      const result = await partners.find(filter).sort({ own: -1, name: 1 });

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao listar parceiros");
    }
  };

  post = async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await partners.create({ ...cleanBody(req.body), own: false });

      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao cadastrar parceiro");
    }
  };

  put = async (req: Request, res: Response): Promise<void> => {
    try {
      const partner = await partners.findById(req.params.id);
      if (!partner) {
        throw new NotFoundError("Parceiro não encontrado.");
      }
      const changes = cleanBody(req.body);
      if (changes.archived === true) {
        if (partner.own) {
          throw new BadRequestError("A Matriz não pode ser arquivada.");
        }
        if (await displays.exists({ partnerId: partner._id, archived: { $ne: true } })) {
          throw new BadRequestError("Esse parceiro ainda tem expositores. Mude-os de parceiro antes de arquivar.");
        }
      }
      partner.set(changes);
      const result = await partner.save();

      res.status(200).json(result);
    } catch (error) {
      handleError(res, error, "Erro ao salvar parceiro");
    }
  };

  /** Exclui só parceiro que nunca teve expositor; com histórico, arquive. */
  delete = async (req: Request, res: Response): Promise<void> => {
    try {
      const partner = await partners.findById(req.params.id);
      if (!partner) {
        throw new NotFoundError("Parceiro não encontrado.");
      }
      if (partner.own) {
        throw new BadRequestError("A Matriz não pode ser excluída.");
      }
      if (await displays.exists({ "assignments.partnerId": partner._id })) {
        throw new BadRequestError("Esse parceiro já teve expositor e fica no histórico. Arquive em vez de excluir.");
      }
      await partner.deleteOne();

      res.status(204).send();
    } catch (error) {
      handleError(res, error, "Erro ao excluir parceiro");
    }
  };
}

export default new PartnerController();
