import mongoose from "mongoose";
import { schemaOptions } from "./utils";

export interface PartnerAddress {
  zipCode?: string;
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
}

export interface PartnerDb {
  name: string;
  /** A própria loja (Matriz): sem repasse e sem saldo a receber. */
  own: boolean;
  contactName?: string;
  phone?: string;
  email?: string;
  /** CPF ou CNPJ. */
  document?: string;
  address: PartnerAddress;
  /**
   * % do preço de venda que fica com o parceiro na consignação (padrão 30%).
   * O repasse de cada peça é o preço × (1 − %). Na Matriz não se aplica.
   */
  storeSharePct: number;
  notes?: string;
  archived: boolean;
}

const text = { type: String, trim: true, default: "" };

/**
 * Quem cuida de um ou mais expositores. A Matriz é o parceiro próprio
 * (`own`), criado automaticamente; os outros são lojas onde os expositores
 * ficam em consignação.
 */
const partnerSchema = new mongoose.Schema<PartnerDb>(
  {
    name: { type: String, required: [true, "Informe o nome do parceiro."], trim: true },
    own: { type: Boolean, default: false },
    contactName: text,
    phone: text,
    email: text,
    document: text,
    address: {
      type: new mongoose.Schema<PartnerAddress>(
        {
          zipCode: text,
          street: text,
          number: text,
          complement: text,
          district: text,
          city: text,
          state: { type: String, trim: true, uppercase: true, maxlength: [2, "Use a sigla do estado (ex.: RS)."], default: "" },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    storeSharePct: {
      type: Number,
      default: 30,
      min: [0, "A parte do parceiro vai de 0% a 100%."],
      max: [100, "A parte do parceiro vai de 0% a 100%."],
    },
    notes: text,
    archived: { type: Boolean, default: false },
  },
  schemaOptions,
);

// Um parceiro próprio só (a Matriz).
partnerSchema.index({ own: 1 }, { unique: true, partialFilterExpression: { own: true } });

const partners = mongoose.model("partners", partnerSchema);

export default partners;
