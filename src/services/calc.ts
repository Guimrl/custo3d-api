import lodash from "lodash";
import { DEFAULT_SETTINGS } from "../config/defaultSettings";
import type {
  BundleResult,
  CostLine,
  CostResult,
  PriceAnalysis,
  PriceTier,
  Settings,
  Spool,
  Supply,
  TierKey,
} from "../types/index";

/**
 * Converte qualquer coisa em número "seguro". Campos de formulário vazios
 * chegam como '' ou undefined; em vez de virar NaN e contaminar a conta,
 * viram 0.
 */
const toSafeNumber = (param: unknown): number => {
  const value = lodash.toNumber(param);

  return lodash.isFinite(value) ? value : 0;
};

/** Converte porcentagem em fração: 15 → 0.15 */
const percentToFraction = (value: unknown): number =>
  lodash.divide(toSafeNumber(value), 100);

/** Arredonda para 2 casas (centavos). */
export const round2 = (value: unknown): number =>
  lodash.round(toSafeNumber(value), 2);

/** Nome amigável de cada faixa, exibido na tela. */
export const TIER_LABELS: Record<TierKey, string> = {
  barato: "Barato",
  ideal: "Ideal",
  caro: "Caro",
};

/**
 * Junta as configurações recebidas com as padrão. Faz o "merge" das faixas
 * separadamente para não perder uma faixa caso só outra tenha sido enviada.
 */
const withDefaults = (settings?: Partial<Settings> | null): Settings => ({
  ...DEFAULT_SETTINGS,
  ...settings,
  tiers: { ...DEFAULT_SETTINGS.tiers, ...settings?.tiers },
});

// ---------------------------------------------------------------------------
// Custos unitários de cada cadastro
// ---------------------------------------------------------------------------

/** Quanto custa 1 grama de filamento deste carretel. Ex.: R$ 100 / 1000 g = R$ 0,10/g */
export const spoolPricePerGram = (
  spool?: Pick<Spool, "pricePaid" | "weightGrams"> | null,
): number => {
  const weight = toSafeNumber(spool?.weightGrams);

  return weight > 0 ? toSafeNumber(spool?.pricePaid) / weight : 0;
};

/** Quanto custa 1 unidade de um insumo. Ex.: 100 argolas por R$ 15 = R$ 0,15/un */
export const supplyUnitCost = (
  supply?: Pick<Supply, "pricePaid" | "quantityPurchased"> | null,
): number => {
  const quantityPurchased = toSafeNumber(supply?.quantityPurchased);

  return quantityPurchased > 0
    ? toSafeNumber(supply?.pricePaid) / quantityPurchased
    : 0;
};

/**
 * Só os campos de um equipamento que entram na conta. Aceita tanto o tipo do
 * front quanto o documento do Mongoose (que tem campos a mais).
 */
export type EquipmentCostFields = Partial<
  Record<"price" | "lifespanHours" | "powerWatts", number>
> & {
  maintenancePerHour?: number | null;
  /** Só placas: consumo da impressora com ela, em %. */
  energyPct?: number | null;
};

/** Custos por hora de uso de um equipamento. */
export interface HourlyCost {
  /** R$/h de depreciação: preço ÷ vida útil. */
  depreciation: number;
  /** kWh consumidos por hora: watts ÷ 1000. */
  energyKwh: number;
  /** R$/h de manutenção informado no cadastro. */
  maintenance: number;
}

/**
 * Depreciação = quanto do valor do equipamento você "gasta" a cada hora de uso.
 * Ex.: impressora de R$ 3.000 com vida útil de 3.000 h → R$ 1,00 por hora.
 */
export const equipmentHourlyCost = (
  equipment?: EquipmentCostFields | null,
): HourlyCost => {
  if (!equipment) {
    return { depreciation: 0, energyKwh: 0, maintenance: 0 };
  }

  const lifespan = toSafeNumber(equipment.lifespanHours);

  return {
    depreciation: lifespan > 0 ? toSafeNumber(equipment.price) / lifespan : 0,
    energyKwh: toSafeNumber(equipment.powerWatts) / 1000,
    maintenance: toSafeNumber(equipment.maintenancePerHour),
  };
};

/**
 * Consumo de energia de uma impressão com vários filamentos: vale o do
 * filamento com mais gramas (é ele que define as temperaturas). Sem nenhum, 100%.
 */
export const dominantEnergyPct = (rows: { grams?: number | string; energyPct?: number | null }[]): number => {
  const heaviest = lodash.maxBy(
    rows.filter((row) => toSafeNumber(row.energyPct) > 0),
    (row) => toSafeNumber(row.grams),
  );

  return heaviest ? toSafeNumber(heaviest.energyPct) : 100;
};

/** Chave para juntar o mesmo carretel usado em várias placas (carretel removido: descrição e preço). */
const filamentKey = (filament: { spoolId?: unknown; label?: string; pricePerGram?: number }) =>
  filament.spoolId ? String(filament.spoolId) : `${filament.label ?? ""}|${filament.pricePerGram ?? 0}`;

/**
 * Soma as placas de uma impressão: o tempo total e os filamentos, com os gramas
 * do mesmo carretel juntos (duas placas amarelas viram uma linha só).
 */
export const combinePlates = <
  Filament extends { spoolId?: unknown; label?: string; pricePerGram?: number; grams: number },
>(
    plates: { hours?: number | string; filaments: Filament[] }[],
  ): { printHours: number; filaments: Filament[] } => {
  const byKey = new Map<string, Filament>();
  let printHours = 0;

  for (const plate of plates) {
    printHours += toSafeNumber(plate.hours);
    for (const filament of plate.filaments) {
      const key = filamentKey(filament);
      const grams = toSafeNumber(byKey.get(key)?.grams) + toSafeNumber(filament.grams);
      byKey.set(key, { ...(byKey.get(key) ?? filament), grams: round2(grams) });
    }
  }

  return { printHours, filaments: [...byKey.values()] };
};

/** Consumo médio das placas, pesado pelo tempo: 1 h a 100% e 3 h a 120% = 115%. */
export const platesEnergyPct = (plates: { hours?: number | string; energyPct: number }[]): number => {
  const totalHours = plates.reduce((sum, plate) => sum + toSafeNumber(plate.hours), 0);

  return totalHours > 0
    ? plates.reduce((sum, plate) => sum + toSafeNumber(plate.hours) * plate.energyPct, 0) / totalHours
    : 100;
};

/** % final do consumo da impressora: material × placa (sem valor = 100%). */
export const energyFactorPct = (materialPct?: number | null, plate?: Pick<EquipmentCostFields, "energyPct"> | null) => {
  const material = toSafeNumber(materialPct) > 0 ? toSafeNumber(materialPct) : 100;
  const plateFactor = plate && toSafeNumber(plate.energyPct) > 0 ? toSafeNumber(plate.energyPct) : 100;

  return (material * plateFactor) / 100;
};

// ---------------------------------------------------------------------------
// Precificação
// ---------------------------------------------------------------------------

/**
 * Preço de venda para um markup, já compensando a taxa da plataforma.
 *
 * Por que dividir por (1 − taxa)? Se a plataforma fica com 10%, você recebe só
 * 90% do preço. Para receber R$ 20 líquidos, precisa cobrar 20 ÷ 0,9 = R$ 22,22.
 */
export const priceForMarkup = (
  unitCost: number,
  markupPct: number,
  platformFeePct = 0,
): number => {
  const feeFactor = 1 - percentToFraction(platformFeePct);

  // Taxa de 100% ou mais: impossível precificar.
  if (feeFactor <= 0) {
    return 0;
  }

  return (
    (toSafeNumber(unitCost) * (1 + percentToFraction(markupPct))) / feeFactor
  );
};

/**
 * Analisa um preço de venda: lucro, margem e quanto de desconto ainda cabe.
 *
 * Margem × Markup (confusão comum):
 *  - Markup = lucro ÷ CUSTO  → "somei 100% em cima do custo"
 *  - Margem = lucro ÷ PREÇO  → "50% do que o cliente paga é lucro"
 *  Custo 10, preço 20: markup 100%, margem 50%.
 */
export const analyzePrice = (
  unitCost: number,
  price: number,
  settings: Partial<Settings> = {},
): PriceAnalysis => {
  const fullSettings = withDefaults(settings);
  const cost = toSafeNumber(unitCost);
  const salePrice = toSafeNumber(price);
  const feeFactor = 1 - percentToFraction(fullSettings.platformFeePct);
  const net = salePrice * feeFactor;
  const fee = salePrice - net;
  const profit = net - cost;
  const marginPct = salePrice > 0 ? (profit / salePrice) * 100 : 0;
  const markupPct = cost > 0 ? (profit / cost) * 100 : 0;

  // Preço de empate: aquele em que o líquido cobre exatamente o custo.
  const breakEvenPrice = feeFactor > 0 ? cost / feeFactor : Infinity;
  // Preço com margem mínima: líquido − custo = margemMín × preço
  //   → preço × (1 − taxa − margemMín) = custo
  const minMarginFactor =
    feeFactor - percentToFraction(fullSettings.minMarginPct);
  const minMarginPrice =
    minMarginFactor > 0 ? cost / minMarginFactor : Infinity;

  /** Quanto % dá para descontar do preço atual até chegar no preço-alvo. */
  const discountTo = (target: number) =>
    salePrice > 0 && lodash.isFinite(target)
      ? (lodash.max([0, (1 - target / salePrice) * 100]) ?? 0)
      : 0;

  return {
    price: round2(salePrice),
    fee: round2(fee),
    net: round2(net),
    profit: round2(profit),
    marginPct: round2(marginPct),
    markupPct: round2(markupPct),
    breakEvenPrice: round2(breakEvenPrice),
    minMarginPrice: round2(minMarginPrice),
    maxDiscountPct: round2(discountTo(breakEvenPrice)),
    maxDiscountKeepingMarginPct: round2(discountTo(minMarginPrice)),
  };
};

/** Calcula as faixas Barato / Ideal / Caro a partir do custo por peça. */
export const priceTiers = (
  unitCost: number,
  settings: Partial<Settings> = {},
): PriceTier[] => {
  const fullSettings = withDefaults(settings);

  return (Object.entries(fullSettings.tiers) as [TierKey, number][]).map(
    ([key, markupPct]) => {
      const price = priceForMarkup(
        unitCost,
        markupPct,
        fullSettings.platformFeePct,
      );

      // targetMarkupPct = o markup configurado; markupPct (de analyzePrice) = o markup real
      // depois da taxa de venda. Sem taxa, os dois são iguais.
      return {
        key,
        label: TIER_LABELS[key] || key,
        targetMarkupPct: toSafeNumber(markupPct),
        ...analyzePrice(unitCost, price, fullSettings),
      };
    },
  );
};

// ---------------------------------------------------------------------------
// Cálculo do custo de uma impressão
// ---------------------------------------------------------------------------

/** Tudo que o cálculo precisa saber sobre uma impressão. */
export interface CostInput {
  settings?: Partial<Settings> | null;
  printer?: EquipmentCostFields | null;
  dryer?: EquipmentCostFields | null;
  /** Placa de impressão: desgaste por hora e ajuste do consumo. */
  plate?: EquipmentCostFields | null;
  /** Bico: desgaste por hora de impressão. */
  nozzle?: EquipmentCostFields | null;
  /** Consumo da impressora com o material usado, em % (vazio = 100%). Ver dominantEnergyPct. */
  energyPct?: number | null;
  printHours?: number | string;
  dryHours?: number | string;
  laborMinutes?: number | string;
  /** Peças produzidas no lote (mínimo 1). */
  quantity?: number | string;
  /** Cada filamento: gramas usadas e preço por grama do carretel. */
  filaments?: { grams?: number | string; pricePerGram?: number }[];
  /** Cada insumo: quantidade usada e custo unitário. */
  supplies?: { qty?: number | string; unitCost?: number }[];
  extraCost?: number | string;
}

/**
 * Calcula o custo de produção de um lote de peças.
 *
 * Passo a passo:
 *  1. Filamento   = Σ gramas × preço/grama de cada carretel
 *  2. Materiais   = Σ quantidade × custo unitário de cada insumo
 *  3. Energia     = (kWh impressora × % material × % placa × horas
 *                   + kWh secadora × horas secagem) × R$/kWh
 *  4. Desgastes   = (depreciação + manutenção) × horas de cada equipamento
 *                   (a placa e o bico se desgastam nas horas de impressão)
 *  5. Mão de obra = minutos ÷ 60 × R$/h
 *  6. Falha       = % sobre (filamento + energia + desgastes), que é o que se
 *                   perde quando uma impressão dá errado e precisa ser refeita
 *  7. Total ÷ quantidade = custo por peça
 */
export const calculateCost = (input: CostInput): CostResult => {
  const settings = withDefaults(input.settings);
  const printHours = toSafeNumber(input.printHours);
  const dryHours = toSafeNumber(input.dryHours);
  // Garante pelo menos 1 peça e número inteiro (evita divisão por zero).
  const quantity =
    lodash.max([1, lodash.floor(toSafeNumber(input.quantity) || 1)]) ?? 1;

  const printer = equipmentHourlyCost(input.printer);
  const dryer = equipmentHourlyCost(input.dryer);
  const plate = equipmentHourlyCost(input.plate);
  const nozzle = equipmentHourlyCost(input.nozzle);
  // Consumo da impressora: o material (PETG gasta mais que PLA) e a placa (placa fria gasta menos).
  const energyPct = energyFactorPct(input.energyPct, input.plate);

  // 1. Filamento
  const filamentGrams = lodash.sumBy(input.filaments || [], (filament) =>
    toSafeNumber(filament.grams),
  );
  const filament = lodash.sumBy(
    input.filaments || [],
    (usedFilament) =>
      toSafeNumber(usedFilament.grams) *
      toSafeNumber(usedFilament.pricePerGram),
  );
  // 2. Outros materiais
  const supplies = lodash.sumBy(
    input.supplies || [],
    (usedSupply) =>
      toSafeNumber(usedSupply.qty) * toSafeNumber(usedSupply.unitCost),
  );
  // 3. Energia
  const energyKwh = printer.energyKwh * printHours * (energyPct / 100) + dryer.energyKwh * dryHours;
  const energy = energyKwh * toSafeNumber(settings.kwhPrice);
  // 4. Desgaste dos equipamentos
  const printerWear = (printer.depreciation + printer.maintenance) * printHours;
  const dryerWear = dryer.depreciation * dryHours;
  const plateWear = plate.depreciation * printHours;
  const nozzleWear = nozzle.depreciation * printHours;
  // 5. Mão de obra e extras
  const labor =
    (toSafeNumber(input.laborMinutes) / 60) *
    toSafeNumber(settings.laborHourRate);
  const extra = toSafeNumber(input.extraCost);
  // 6. Margem de falha: só sobre o que é perdido numa reimpressão.
  //    Insumos (argola, ímã) e mão de obra normalmente não se perdem.
  const failureBase = filament + energy + printerWear + dryerWear + plateWear + nozzleWear;
  const failure = failureBase * percentToFraction(settings.failureRatePct);

  // 7. Totais
  const total =
    filament +
    supplies +
    energy +
    printerWear +
    dryerWear +
    plateWear +
    nozzleWear +
    labor +
    extra +
    failure;
  const unitCost = total / quantity;

  const breakdown: CostLine[] = (
    [
      { key: "filament", label: "Filamento", value: filament },
      { key: "supplies", label: "Outros materiais", value: supplies },
      { key: "energy", label: "Energia", value: energy },
      {
        key: "printerWear",
        label: "Desgaste da impressora",
        value: printerWear,
      },
      { key: "dryerWear", label: "Desgaste da secadora", value: dryerWear },
      { key: "plateWear", label: "Desgaste da placa", value: plateWear },
      { key: "nozzleWear", label: "Desgaste do bico", value: nozzleWear },
      { key: "labor", label: "Mão de obra", value: labor },
      { key: "extra", label: "Custos extras", value: extra },
      {
        key: "failure",
        label: `Margem de falha (${toSafeNumber(settings.failureRatePct)}%)`,
        value: failure,
      },
    ] satisfies CostLine[]
  ).map((line) => ({ ...line, value: round2(line.value) }));

  return {
    quantity,
    filamentGrams: round2(filamentGrams),
    energyKwh: round2(energyKwh),
    energyPct: round2(energyPct),
    breakdown,
    depreciation: {
      printer: printer.depreciation * printHours,
      dryer: dryerWear,
      plate: plateWear,
      nozzle: nozzleWear,
    },
    totalCost: round2(total),
    unitCost: round2(unitCost),
    pricing: priceTiers(unitCost, settings),
  };
};

// ---------------------------------------------------------------------------
// Simulações de venda
// ---------------------------------------------------------------------------

/** Simula um desconto percentual sobre um preço e devolve a análise do preço final. */
export const simulateDiscount = (
  unitCost: number,
  price: number,
  discountPct: number,
  settings: Partial<Settings> = {},
): PriceAnalysis & { discountPct: number } => {
  const finalPrice = toSafeNumber(price) * (1 - percentToFraction(discountPct));

  return {
    discountPct: toSafeNumber(discountPct),
    ...analyzePrice(unitCost, finalPrice, settings),
  };
};

/**
 * Promoção "leve X, pague Y". Ex.: compre 1 leve 2 → take = 2, pay = 1.
 *
 * O cliente paga Y peças, mas você produz X peças. A promoção só vale a pena
 * se o que entra (Y × preço, menos taxa) for maior que X × custo.
 */
export const simulateBundle = (
  unitCost: number,
  unitPrice: number,
  take: number,
  pay: number,
  settings: Partial<Settings> = {},
): BundleResult => {
  const fullSettings = withDefaults(settings);
  const takeQuantity = lodash.max([1, lodash.floor(toSafeNumber(take))]) ?? 1;
  // Não dá para pagar mais do que leva.
  const payQuantity = lodash.clamp(
    lodash.floor(toSafeNumber(pay)),
    0,
    takeQuantity,
  );
  const bundlePrice = toSafeNumber(unitPrice) * payQuantity;
  const bundleCost = toSafeNumber(unitCost) * takeQuantity;
  // Reaproveita analyzePrice tratando o pacote como se fosse "uma peça".
  const analysis = analyzePrice(bundleCost, bundlePrice, fullSettings);

  return {
    take: takeQuantity,
    pay: payQuantity,
    bundlePrice: round2(bundlePrice),
    bundleCost: round2(bundleCost),
    effectiveUnitPrice: round2(bundlePrice / takeQuantity),
    effectiveDiscountPct: round2((1 - payQuantity / takeQuantity) * 100),
    profit: analysis.profit,
    marginPct: analysis.marginPct,
    viable: analysis.profit > 0,
    meetsMinMargin:
      analysis.marginPct >= toSafeNumber(fullSettings.minMarginPct),
  };
};

/**
 * Preço unitário mínimo para que "leve X, pague Y" não dê prejuízo
 * (breakEven) ou mantenha a margem mínima (keepingMinMargin).
 * Ex.: custo 10, leve 2 pague 1 → precisa vender a peça por pelo menos R$ 20.
 */
export const minUnitPriceForBundle = (
  unitCost: number,
  take: number,
  pay: number,
  settings: Partial<Settings> = {},
): { breakEven: number; keepingMinMargin: number } => {
  const fullSettings = withDefaults(settings);
  const takeQuantity = lodash.max([1, toSafeNumber(take)]) ?? 1;
  const payQuantity = lodash.max([1, toSafeNumber(pay)]) ?? 1;
  const feeFactor = 1 - percentToFraction(fullSettings.platformFeePct);
  const minMarginFactor =
    feeFactor - percentToFraction(fullSettings.minMarginPct);
  const costPerPaidPiece =
    (toSafeNumber(unitCost) * takeQuantity) / payQuantity;

  return {
    breakEven: feeFactor > 0 ? round2(costPerPaidPiece / feeFactor) : Infinity,
    keepingMinMargin:
      minMarginFactor > 0
        ? round2(costPerPaidPiece / minMarginFactor)
        : Infinity,
  };
};
