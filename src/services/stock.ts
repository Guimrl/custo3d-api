import type { ClientSession, Types } from "mongoose";
import spools from "../models/Spools";
import supplies from "../models/Supply";

type Id = Types.ObjectId | string | null | undefined;

interface StockItems {
  filaments: { spoolId?: Id; label?: string; grams: number }[];
  supplies: { supplyId?: Id; label?: string; qty: number }[];
}

type StockSign = 1 | -1;

const applyFilamentStock = async (
  filament: StockItems["filaments"][number],
  sign: StockSign,
  session?: ClientSession,
): Promise<string[]> => {
  if (!filament.spoolId || !filament.grams) {
    return [];
  }

  const warnings: string[] = [];
  if (sign < 0) {
    const spool = await spools.findById(filament.spoolId).session(session ?? null);
    if (!spool) {
      warnings.push(`Carretel "${filament.label}" não existe mais.`);
    } else if (spool.remainingGrams < filament.grams) {
      warnings.push(
        `Carretel "${filament.label}" tinha só ${spool.remainingGrams} g (usado ${filament.grams} g). Ficou zerado.`,
      );
    }
  }

  await spools.updateOne({ _id: filament.spoolId }, [
    {
      $set: {
        remainingGrams: {
          $max: [0, { $add: ["$remainingGrams", sign * filament.grams] }],
        },
      },
    },
  ], { session });

  return warnings;
};

const applySupplyStock = async (
  usedSupply: StockItems["supplies"][number],
  sign: StockSign,
  session?: ClientSession,
): Promise<string[]> => {
  if (!usedSupply.supplyId || !usedSupply.qty) {
    return [];
  }

  const warnings: string[] = [];
  if (sign < 0) {
    const supply = await supplies.findById(usedSupply.supplyId).session(session ?? null);
    if (!supply) {
      warnings.push(`Material "${usedSupply.label}" não existe mais.`);
    } else if (supply.quantityRemaining < usedSupply.qty) {
      warnings.push(
        `Material "${usedSupply.label}" tinha só ${supply.quantityRemaining} ${supply.unit}. Ficou zerado.`,
      );
    }
  }

  await supplies.updateOne({ _id: usedSupply.supplyId }, [
    {
      $set: {
        quantityRemaining: {
          $max: [0, { $add: ["$quantityRemaining", sign * usedSupply.qty] }],
        },
      },
    },
  ], { session });

  return warnings;
};

/**
 * Aplica a baixa (-1) ou o estorno (+1).
 * @returns Avisos legíveis (ex.: "o carretel ficou zerado"), mostrar no front.
 */
export const applyStock = async (
  items: StockItems,
  sign: StockSign,
  session?: ClientSession,
): Promise<string[]> => {
  // Um por vez: dentro de uma transação, as operações não podem rodar em paralelo.
  const warnings: string[] = [];
  for (const filament of items.filaments) {
    warnings.push(...(await applyFilamentStock(filament, sign, session)));
  }
  for (const usedSupply of items.supplies) {
    warnings.push(...(await applySupplyStock(usedSupply, sign, session)));
  }

  return warnings;
};
