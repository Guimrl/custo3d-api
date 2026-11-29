import type { ClientSession } from "mongoose";
import partners from "../models/Partner";

/** Garante o parceiro próprio (Matriz), dono dos expositores que vocês mesmos levam. */
export const ensureOwnPartner = async (session?: ClientSession) =>
  (await partners.findOneAndUpdate(
    { own: true },
    { $setOnInsert: { name: "Matriz", own: true } },
    { upsert: true, new: true, session },
  ))!;
