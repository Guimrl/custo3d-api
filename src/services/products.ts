/**
 * Regras do catálogo de produtos que não dependem do banco (testadas em
 * test/products.test.ts).
 */
import lodash from "lodash";
import { Types } from "mongoose";
import type { ColorMode, ProductVariant } from "../types/index";
import { BadRequestError } from "../utils/handleError";
import { round2 } from "./calc";

/** Parte da loja na consignação: ela fica com 30%, o repasse padrão é 70%. */
export const STORE_SHARE = 0.3;

/** Nome da cor criada quando o produto não informa nenhuma. */
export const DEFAULT_VARIANT_NAME = "Padrão";

/** Repasse padrão da consignação para um preço de venda. */
export const defaultConsignmentPrice = (suggestedPrice: unknown): number =>
  round2(Number(suggestedPrice || 0) * (1 - STORE_SHARE));

/**
 * Peças que já existem de cada cor, informadas no cadastro: `[{ name, quantity }]`
 * pelo nome da cor (a cor nova ainda não tem id). Zero ou vazio sai.
 */
export const cleanInitialStock = (rows: unknown): { name: string; quantity: number }[] =>
  (Array.isArray(rows) ? rows : [])
    .map((row: { name?: unknown; quantity?: unknown }) => ({ name: String(row?.name ?? "").trim(), quantity: Number(row?.quantity) || 0 }))
    .filter((row) => row.name && row.quantity !== 0)
    .map((row) => {
      if (!Number.isInteger(row.quantity) || row.quantity < 0) {
        throw new BadRequestError(`A quantidade em estoque de "${row.name}" precisa ser um número inteiro.`);
      }

      return row;
    });

/**
 * Quantidade desejada no estoque da Matriz por cor, informada no cadastro:
 * `[{ name, quantity }]` (pelo nome, porque a cor nova ainda não tem id).
 * Zero vale (zerar a cor).
 */
export const cleanStockTargets = (rows: unknown): { name: string; quantity: number }[] =>
  (Array.isArray(rows) ? rows : [])
    .map((row: { name?: unknown; quantity?: unknown }) => ({ name: String(row?.name ?? "").trim(), quantity: row?.quantity }))
    .filter((row) => row.name && row.quantity !== "" && row.quantity !== null && row.quantity !== undefined)
    .map((row) => {
      const quantity = Number(row.quantity);
      if (!Number.isInteger(quantity) || quantity < 0) {
        throw new BadRequestError(`A quantidade em estoque de "${row.name}" precisa ser um número inteiro, zero ou mais.`);
      }

      return { name: row.name, quantity };
    });

/** Mudança de estoque para chegar na quantidade desejada: + entra, − sai, 0 nada. */
export const stockDifference = (current: number, target: number) => target - current;

/** Preço sugerido ao parceiro; sem ele, o preço de venda direta. */
export const partnerShelfPrice = (product?: { partnerPrice?: number | null; suggestedPrice?: number | null } | null): number =>
  Number(product?.partnerPrice) || Number(product?.suggestedPrice) || 0;

/** Repasse por peça num parceiro: preço × (1 − parte do parceiro). */
export const partnerConsignmentPrice = (suggestedPrice: unknown, storeSharePct: unknown): number => {
  const share = Number(storeSharePct);

  return round2(Number(suggestedPrice || 0) * (1 - (Number.isFinite(share) ? share : STORE_SHARE * 100) / 100));
};

interface VariantRow extends Omit<ProductVariant, "id"> {
  _id?: Types.ObjectId;
}

/** Cor única é sempre "solid"; com 2+ cores, faixas é o padrão. */
const modeFor = (colors: string[] | undefined, mode: unknown): ColorMode => {
  if (!colors || colors.length <= 1) {
    return "solid";
  }

  return mode === "gradient" ? "gradient" : "stripes";
};

/**
 * Limpa as cores (variações) enviadas pelo front:
 * - mantém o id das que já existem (os movimentos de estoque vão apontar para ele);
 * - descarta linhas sem nome;
 * - sem nenhuma cor, cria a "Padrão";
 * - recusa dois nomes iguais no mesmo produto.
 */
export const cleanVariants = (variants: unknown): VariantRow[] => {
  const rows = (Array.isArray(variants) ? variants : []) as Partial<ProductVariant & { _id: string }>[];

  const cleaned = rows
    .map((row) => {
      const id = row.id ?? row._id;
      const colors = Array.isArray(row.colors) ? row.colors.filter(Boolean).map(String) : undefined;

      return {
        ...(id && Types.ObjectId.isValid(String(id)) ? { _id: new Types.ObjectId(String(id)) } : {}),
        name: String(row.name ?? "").trim(),
        colors: colors?.length ? colors : undefined,
        colorMode: modeFor(colors, row.colorMode),
        photoUrl: row.photoUrl ? String(row.photoUrl).trim() : undefined,
        archived: Boolean(row.archived),
      };
    })
    .filter((row) => row.name);

  if (!cleaned.length) {
    return [{ name: DEFAULT_VARIANT_NAME, colorMode: "solid", archived: false }];
  }

  const repeated = lodash.find(
    lodash.groupBy(cleaned, (row) => row.name.toLowerCase()),
    (group) => group.length > 1,
  );
  if (repeated) {
    throw new BadRequestError(`O produto tem duas cores chamadas "${repeated[0].name}".`);
  }

  return cleaned;
};

interface FilamentColors {
  colors?: string[];
  colorHex?: string;
}

/** Cores usadas nos filamentos de uma impressão, sem repetir (para a cor inicial do produto). */
export const colorsFromFilaments = (filaments: FilamentColors[] = []): string[] =>
  lodash.uniqBy(
    filaments.flatMap((filament) =>
      filament.colors?.length ? filament.colors : filament.colorHex ? [filament.colorHex] : [],
    ),
    (color) => color.toLowerCase(),
  );
