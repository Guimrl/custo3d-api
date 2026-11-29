import mongoose, { type ClientSession } from "mongoose";

/**
 * Roda `work` numa transação do banco: ou tudo é gravado, ou nada.
 * Toda operação dentro dela precisa receber a `session`.
 * O MongoDB pode repetir `work` em erros temporários, então ele não deve ter
 * efeitos fora do banco.
 */
export const inTransaction = async <T>(work: (session: ClientSession) => Promise<T>): Promise<T> => {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      result = await work(session);
    });

    return result as T;
  } finally {
    await session.endSession();
  }
};
