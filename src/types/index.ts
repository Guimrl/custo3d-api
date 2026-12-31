export interface DbFields {
  id: string;
  createdAt?: string;
  updatedAt?: string;
}

// Configurações
export type TierKey = "barato" | "ideal" | "caro";

/** Markup (% somado sobre o custo) de cada faixa. */
export type Tiers = Record<TierKey, number>;

export interface Settings {
  /** R$ por kWh (conta de luz ÷ kWh consumidos, já com impostos). */
  kwhPrice: number;
  /** % somado sobre material/energia/desgaste para cobrir impressões que falham. */
  failureRatePct: number;
  /** R$ por hora do seu trabalho manual (pós-processo, pintura, montagem). */
  laborHourRate: number;
  /** % que a plataforma/maquininha retém da venda. */
  platformFeePct: number;
  /** Margem de lucro mínima aceitável — base do "desconto seguro". */
  minMarginPct: number;
  /** Markup de cada faixa de preço. */
  tiers: Tiers;
  /** Abaixo de quantos gramas um carretel aparece como "acabando" no painel. */
  lowStockGrams?: number;
  currency?: string;
}

// Equipamentos
export type EquipmentType = "printer" | "dryer" | "plate" | "nozzle";

export interface Equipment {
  type: EquipmentType;
  name: string;
  brand?: string;
  /** Quanto foi pago */
  price: number;
  /** Em quantas horas de uso o equipamento "se paga" (vida útil estimada). */
  lifespanHours: number;
  /** Consumo médio real durante o uso, em watts. */
  powerWatts: number;
  /** Custo de manutenção rateado por hora (bicos, correias, PEI…). Só impressoras. */
  maintenancePerHour?: number;
  /** Só placas: consumo da impressora com esta placa, em % (placa fria ≈ 70%). */
  energyPct?: number;
  /** Só placas: acabamento que deixa na peça (ex.: estrelas, fibra de carbono). */
  finish?: string;
  /** Só placas: impressora em que serve. Vazio = todas. */
  printerId?: string | null;
  /** Só bicos: material (ex.: aço endurecido). */
  nozzleMaterial?: string;
  /** Só bicos: diâmetro em mm (0.2 ou 0.4). */
  nozzleSize?: number;
  /** Só bicos: impressora em que encaixa. */
  nozzleFit?: string;
  /** Só placas e bicos: vem escolhido ao calcular. */
  isDefault?: boolean;
  /** Marcação manual: o equipamento já se pagou. */
  paidOff?: boolean;
  paidOffAt?: string | null;
  /** Horas de uso antes de começar a registrar no app (entram no desgaste recuperado). */
  hoursBeforeApp?: number;
  /** Calculado na listagem: uso e desgaste já cobrado nas peças. */
  payback?: Payback;
  active?: boolean;
  /** Link da foto (http/https): de qualquer site ou enviada pelo ImgBB. */
  photoUrl?: string;
  /** Data em que o equipamento foi comprado. */
  purchaseDate?: string;
  notes?: string;
}
export type EquipmentDoc = Equipment & DbFields;

// Tipos de filamento (PLA, PETG…): consumo e temperaturas típicas
export interface FilamentType {
  name: string;
  /** Consumo da impressora com este material, em % do cadastrado nela (PLA = 100%). */
  energyPct: number;
  nozzleTemp?: number | null;
  bedTemp?: number | null;
  notes?: string;
}
export type FilamentTypeDoc = FilamentType & DbFields;

// Carretéis de filamento
export type ColorMode = "solid" | "stripes" | "gradient";

export interface Spool {
  material: string;
  brand?: string;
  /** Nome da cor (ex.: "Azul + Roxo"). */
  color: string;
  /** Primeira cor em hexadecimal. Mantida por compatibilidade: é sempre igual a colors[0]. */
  colorHex?: string;
  /** Todas as cores do filamento em hexadecimal (1 para cor sólida, 2+ para multicolor). */
  colors?: string[];
  /** Como desenhar a amostra quando há mais de uma cor. */
  colorMode?: ColorMode;
  /** Marca cadastrada em /brands. O campo `brand` guarda o nome dela (texto). */
  brandId?: string | null;
  /** Tipo do material dentro da marca (ex.: Lite, Silk, Rainbow). */
  materialType?: string;
  /** Link da foto do carretel. */
  photoUrl?: string;
  diameter?: number;
  /** Peso líquido de filamento que veio no carretel (g). */
  weightGrams: number;
  /** Quanto ainda resta (g). É descontado quando uma impressão é concluída. */
  remainingGrams: number;
  /** Peso do carretel vazio (tara), para conferir o restante pesando na balança. */
  emptySpoolGrams?: number;
  /** Temperatura do bico que você usa neste carretel (°C). */
  nozzleTemp?: number | null;
  /** Temperatura da mesa que você usa neste carretel (°C). */
  bedTemp?: number | null;
  /** Consumo da impressora com este carretel, em %. Vazio = o do tipo de filamento. */
  energyPct?: number | null;
  /** Quanto você pagou pelo carretel inteiro. */
  pricePaid: number;
  purchaseDate?: string;
  supplier?: string;
  archived?: boolean;
  notes?: string;
}
export type SpoolDoc = Spool & DbFields;

// Marcas de filamento
/** Um material vendido pela marca e os tipos dele (ex.: PLA → Lite, Silk, Rainbow). */
export interface BrandMaterial {
  material: string;
  types: string[];
}

export interface Brand {
  name: string;
  materials: BrandMaterial[];
  /** Peso do carretel vazio (tara) da marca: vira o padrão dos carretéis dela. */
  emptySpoolGrams?: number;
  notes?: string;
}
export type BrandDoc = Brand & DbFields;

// Catálogo de produtos
/** Uma cor do produto (Pikachu Normal, Pikachu Shiny). Cada uma terá estoque próprio. */
export interface ProductVariant {
  id?: string;
  name: string;
  /** Cores em hexadecimal, no mesmo formato dos carretéis. */
  colors?: string[];
  colorMode?: ColorMode;
  /** Foto específica da cor (opcional). */
  photoUrl?: string;
  archived?: boolean;
}

/** Peça de catálogo vendida várias vezes. Outro personagem = outro produto. */
export interface Product {
  name: string;
  /** Agrupa na Vitrine (ex.: "Pokémon"). */
  collectionName?: string;
  description?: string;
  photoUrl?: string;
  /** Custo de referência por peça (R$), até existir produção ligada ao produto. */
  unitCost: number;
  /** Preço de venda ao cliente (R$). */
  suggestedPrice: number;
  /** Repasse padrão por peça na consignação (R$). Padrão: 70% do preço. */
  consignmentPrice: number;
  /** Preço sugerido ao parceiro (R$); 0 = o preço de venda. Ele pode vender por outro. */
  partnerPrice?: number;
  /** Impressão de onde o produto foi criado ("Transformar em produto"). */
  sourcePrintId?: string | null;
  /** Como o custo por peça foi calculado (botão "Calcular" do cadastro). */
  costSheet?: Record<string, unknown> | null;
  /** Pelo menos uma; sem cor informada, nasce a "Padrão". */
  variants: ProductVariant[];
  /** simple: peça com estoque próprio; combo: conjunto de outros produtos, sem estoque próprio. */
  kind?: ProductKind;
  /** Só no combo: o que vai dentro dele. */
  components?: ComboComponent[];
  archived?: boolean;
  notes?: string;
}

export type ProductKind = "simple" | "combo";

/** Um item do combo: produto, cor (vazia = escolhida na venda) e quantidade por combo. */
export interface ComboComponent {
  productId: unknown;
  variantId?: unknown;
  quantity: number;
}
export type ProductDoc = Product & DbFields;

// Estoque de peças prontas
/** Unidade (filial; a Matriz é a principal), Em análise, expositor ou marketplace. */
export type LocationType = "unit" | "review" | "display" | "marketplace";

export interface Location {
  name: string;
  type: LocationType;
  /** A unidade matriz: recebe a produção e os ajustes. */
  main?: boolean;
  partnerId?: string | null;
}
export type LocationDoc = Location & DbFields;

export type MovementType = "production" | "transfer" | "sale" | "return" | "loss" | "adjustment";

/** Operação que gerou o movimento. */
export type MovementOriginKind = "print" | "manual" | "sale" | "display" | "visit" | "review";

/** Entrada, saída ou transferência de peças. O saldo é a soma dos movimentos. */
export interface StockMovement {
  date: string;
  type: MovementType;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  /** Sempre positiva; a direção vem da origem e do destino. */
  quantity: number;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  /** Custo por peça congelado no movimento. */
  unitCost: number;
  /** Obrigatório em ajuste e perda. */
  reason?: string;
  origin: { kind: MovementOriginKind; id?: string | null };
  /** Este movimento desfaz aquele (estorno). */
  reversalOf?: string | null;
  userName?: string;
}
export type StockMovementDoc = StockMovement & DbFields & {
  /** Preenchido na listagem quando o movimento já foi estornado. */
  reversedById?: string | null;
};

/** Saldo de uma cor num local. */
export interface StockBalance {
  productId: string;
  variantId: string;
  locationId: string;
  quantity: number;
}

/** Peças boas de uma cor que saíram de uma impressão. */
export interface ProducedUnit {
  variantId: string;
  quantity: number;
}

// Vendas da Vitrine
/** Venda direta agora; consignação (fase C) e marketplace (fase E) depois. */
export type SaleChannel = "direct" | "consignment" | "marketplace";

/** Venda não é apagada: cancelada fica no histórico, riscada. */
export type SaleStatus = "registered" | "cancelled";

export type PaymentMethod = "pix" | "cash" | "card" | "other";

/** Um produto e cor da venda, com os valores congelados no dia. */
export interface SaleItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  quantity: number;
  unitPrice: number;
  /** Desconto da venda rateado neste item. */
  discount: number;
  /** Taxas da venda rateadas neste item. */
  fee: number;
  unitCost: number;
  /** Quantidade × preço − desconto. */
  revenue: number;
  profit: number;
  movementId: string;
}

export interface SaleFee {
  name: string;
  amount: number;
}

export interface Sale {
  date: string;
  channel: SaleChannel;
  status: SaleStatus;
  customer?: string;
  paymentMethod?: PaymentMethod | null;
  locationId: string;
  items: SaleItem[];
  fees: SaleFee[];
  subtotal: number;
  discount: number;
  /** Itens − desconto: o que o cliente pagou. */
  total: number;
  feeTotal: number;
  /** Total − taxas: o que fica para nós. */
  received: number;
  cost: number;
  profit: number;
  pieces: number;
  adjustmentMovementIds: string[];
  cancelledAt?: string | null;
  cancelReason?: string;
  notes?: string;
  userName?: string;
}
export type SaleDoc = Sale & DbFields;

/** O que o front manda para registrar uma venda. */
export interface SaleInput {
  date?: string;
  customer?: string;
  paymentMethod?: PaymentMethod | null;
  items: { productId: string; variantId: string; quantity: number; unitPrice: number }[];
  discount?: number;
  fees?: SaleFee[];
  notes?: string;
  /** Vender mesmo sem estoque: grava antes um ajuste de entrada com motivo. */
  confirmMissingStock?: boolean;
  missingStockReason?: string;
}

/** Peças que faltam no estoque para a venda (resposta 409). */
export interface MissingStock {
  productName: string;
  variantName: string;
  available: number;
  needed: number;
}

/**
 * Quanto do valor pago já voltou como desgaste cobrado nas peças (impressões
 * concluídas). Equipamentos medem horas; materiais, quantidade usada.
 */
export interface Payback {
  /** Horas de uso (equipamentos) ou quantidade usada (materiais). */
  used: number;
  /** R$ já cobrados nas peças. */
  recovered: number;
  /** Valor pago. */
  price: number;
  /** recovered ÷ price, em % (pode passar de 100). */
  pct: number;
  /** true quando o recuperado cobre o valor pago. */
  paidOff: boolean;
}

// Outros materiais
/**
 * Qualquer coisa que entra na peça além do filamento: argola de chaveiro, ímã,
 * parafuso, tinta, embalagem… O custo unitário é `pricePaid / quantityPurchased`,
 * ou seja, a média de tudo que você já comprou daquele item.
 */
export interface Supply {
  name: string;
  category?: string;
  /** Link da foto do material. */
  photoUrl?: string;
  /** Unidade de medida: un, par, g, ml, m… */
  unit: string;
  /** Total já comprado (soma de todas as reposições). */
  quantityPurchased: number;
  /** Total já pago por esse total comprado. */
  pricePaid: number;
  /** Quanto ainda há em estoque. */
  quantityRemaining: number;
  supplier?: string;
  /** Data da primeira compra (cadastro). As reposições ficam em `purchases`. */
  purchaseDate?: string;
  /** Histórico de compras: o cadastro e cada reposição, com data, quantidade e valor. */
  purchases?: SupplyPurchase[];
  /** Marcação manual: o material já se pagou. */
  paidOff?: boolean;
  paidOffAt?: string | null;
  /** Calculado na listagem: quanto já foi usado e cobrado nas peças. */
  payback?: Payback;
  archived?: boolean;
  notes?: string;
}
export type SupplyDoc = Supply & DbFields;

/** Uma compra de material (cadastro ou reposição). */
export interface SupplyPurchase {
  date: string;
  quantity: number;
  /** Valor total pago nesta compra. */
  price: number;
}

// Impressões / orçamentos
/** Orçamento não mexe no estoque; concluída já teve o material descontado. */
export type PrintStatus = "orcamento" | "concluida";

export interface PrintFilament {
  spoolId?: string | null;
  label?: string;
  colorHex?: string;
  colors?: string[];
  colorMode?: ColorMode;
  grams: number;
  pricePerGram?: number;
}

/**
 * Uma placa (rodada) da impressão, quando o orçamento é feito "por placas":
 * tempo e filamentos só dela. O total da impressão é a soma de todas.
 */
export interface PrintPlate {
  name?: string;
  /** Tempo desta placa em horas decimais (1h30 = 1.5). */
  hours: number;
  filaments: PrintFilament[];
}

export interface PrintSupply {
  supplyId?: string | null;
  label?: string;
  unit?: string;
  qty: number;
  unitCost?: number;
}

/** O que o formulário da calculadora envia para a API. */
export interface PrintInput {
  name: string;
  customer?: string;
  status?: PrintStatus;
  printerId?: string | null;
  dryerId?: string | null;
  /** Placa de impressão (equipamento do tipo "plate"). */
  plateId?: string | null;
  /** Bico usado (equipamento do tipo "nozzle"). */
  nozzleId?: string | null;
  /** Tempo de impressão em horas decimais (1h30 = 1.5). */
  printHours: number;
  /** Tempo na secadora em horas decimais. */
  dryHours?: number;
  laborMinutes?: number;
  /** Quantas peças saem deste lote. O custo por peça é total ÷ quantity. */
  quantity: number;
  extraCost?: number;
  filaments: PrintFilament[];
  /**
   * Orçamento por placas. Com alguma placa, `printHours` e `filaments` são a
   * soma delas (a API recalcula); vazio = tempo e cores informados direto.
   */
  plates?: PrintPlate[];
  supplies: PrintSupply[];
  /** Preço unitário de venda escolhido (opcional). */
  salePrice?: number | "";
  /** Link da foto da peça pronta. */
  photoUrl?: string;
  /** Data do orçamento. Ao criar, vale hoje se não for informada. */
  quotedAt?: string;
  /** Data da venda do lote. Vazia (null) = ainda não vendido. */
  soldAt?: string | null;
  /**
   * false = ao concluir, não tira os gramas dos carretéis (ex.: impressão lançada
   * depois da pesagem semanal). Os outros materiais continuam sendo descontados.
   */
  deductFilament?: boolean;
  /** Produto do catálogo que esta impressão produz (entra no estoque ao concluir). */
  productId?: string | null;
  /** Peças boas por cor; o custo de cada uma é o total do lote ÷ peças. */
  producedUnits?: ProducedUnit[];
  notes?: string;
}

export interface PrintDoc extends PrintInput, DbFields {
  status: PrintStatus;
  /** true quando o material já foi descontado do estoque. */
  stockDeducted: boolean;
  result: CostResult;
  /** Avisos devolvidos pela API ao dar baixa (ex.: carretel ficou zerado). */
  warnings?: string[];
}

// Resultados de cálculo (produzidos por calc.ts)

export type CostKey =
  | "filament"
  | "supplies"
  | "energy"
  | "printerWear"
  | "dryerWear"
  | "plateWear"
  | "nozzleWear"
  | "labor"
  | "extra"
  | "failure";

/** Uma linha da composição do custo (ex.: "Energia: R$ 1,20"). */
export interface CostLine {
  key: CostKey;
  label: string;
  value: number;
}

/** Análise de um preço de venda: quanto sobra, margem e quanto de desconto cabe. */
export interface PriceAnalysis {
  price: number;
  /** Quanto a plataforma fica. */
  fee: number;
  /** O que entra no seu bolso (preço − taxa). */
  net: number;
  /** Líquido − custo. */
  profit: number;
  /** Lucro ÷ preço × 100. */
  marginPct: number;
  /** Lucro ÷ custo × 100. */
  markupPct: number;
  /** Menor preço possível sem prejuízo. */
  breakEvenPrice: number;
  /** Menor preço que ainda respeita a margem mínima. */
  minMarginPrice: number;
  /** Desconto (%) que leva o lucro a zero. */
  maxDiscountPct: number;
  /** Desconto (%) que leva a margem até a margem mínima. */
  maxDiscountKeepingMarginPct: number;
}

/** Uma faixa de preço (Barato/Ideal/Caro) já analisada. */
export interface PriceTier extends PriceAnalysis {
  key: TierKey;
  label: string;
  /** Markup configurado para a faixa (o `markupPct` herdado é o real, após a taxa). */
  targetMarkupPct: number;
}

/** Resultado completo de `calculateCost`. */
export interface CostResult {
  quantity: number;
  filamentGrams: number;
  energyKwh: number;
  /** Consumo usado na conta, em % do da impressora (material × placa). */
  energyPct?: number;
  breakdown: CostLine[];
  /**
   * Parte do preço de cada equipamento cobrada neste lote, sem arredondar e sem
   * manutenção. Soma o "se pagou": em bicos são frações de centavo por peça, que
   * o arredondamento de `breakdown` distorceria. Impressões antigas não têm.
   */
  depreciation?: Record<EquipmentType, number>;
  /** Custo do lote inteiro. */
  totalCost: number;
  /** Custo de cada peça (totalCost ÷ quantity). */
  unitCost: number;
  pricing: PriceTier[];
}

/** Resultado da simulação "leve X, pague Y". */
export interface BundleResult {
  take: number;
  pay: number;
  /** O que o cliente paga pelo pacote. */
  bundlePrice: number;
  /** Quanto custa para você produzir o pacote. */
  bundleCost: number;
  effectiveUnitPrice: number;
  effectiveDiscountPct: number;
  profit: number;
  marginPct: number;
  /** true se dá lucro. */
  viable: boolean;
  /** true se, além de lucro, respeita a margem mínima. */
  meetsMinMargin: boolean;
}

/** Resumo exibido no Painel (rota GET /api/summary). */
export interface Summary {
  spoolCount: number;
  filamentGrams: number;
  filamentValue: number;
  suppliesValue: number;
  lowSpools: SpoolDoc[];
  lowSupplies: SupplyDoc[];
  printsDone: number;
  printHours: number;
  gramsUsed: number;
  revenue: number;
  cost: number;
  profit: number;
}
