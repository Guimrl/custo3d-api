import mongoose, { type Types } from "mongoose";
import { photoUrl, schemaOptions } from "./utils";

export interface DisplayAssignment {
  partnerId: Types.ObjectId;
  /** Nome da época, para o histórico não depender do cadastro. */
  partnerName: string;
  startedAt: Date;
  endedAt?: Date | null;
}

export interface DisplayDb {
  name: string;
  /** Parceiro com quem o expositor está agora. */
  partnerId: Types.ObjectId;
  /** Local de estoque das peças deste expositor. */
  locationId: Types.ObjectId;
  photoUrl?: string;
  notes?: string;
  /** Onde o expositor já esteve, do mais antigo ao atual. */
  assignments: DisplayAssignment[];
  /** Última contagem (apontamento do que vendeu). */
  lastCountAt?: Date | null;
  archived: boolean;
}

const { ObjectId } = mongoose.Schema.Types;

/**
 * Um expositor físico (o "Expositor azul"). Tem um local de estoque próprio:
 * as peças que estão nele são a soma dos movimentos desse local, como na
 * Matriz. Fica sempre com um parceiro; mudar de parceiro guarda o histórico.
 */
const displaySchema = new mongoose.Schema<DisplayDb>(
  {
    name: { type: String, required: [true, "Informe o nome do expositor."], trim: true },
    partnerId: { type: ObjectId, ref: "partners", required: [true, "Escolha o parceiro."] },
    locationId: { type: ObjectId, ref: "locations", required: true },
    photoUrl,
    notes: { type: String, trim: true, default: "" },
    assignments: {
      type: [
        {
          _id: false,
          partnerId: { type: ObjectId, ref: "partners", required: true },
          partnerName: { type: String, required: true },
          startedAt: { type: Date, required: true },
          endedAt: { type: Date, default: null },
        },
      ],
      default: [],
    },
    lastCountAt: { type: Date, default: null },
    archived: { type: Boolean, default: false },
  },
  schemaOptions,
);

displaySchema.index({ partnerId: 1 });
displaySchema.index({ locationId: 1 }, { unique: true });

const displays = mongoose.model("displays", displaySchema);

export default displays;
