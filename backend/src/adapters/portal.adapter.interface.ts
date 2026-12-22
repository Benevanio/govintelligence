export interface PortalCapabilities {
  type: string;
  hasApi: boolean;
  hasScraping: boolean;
  hasExport: boolean;
  exportFormats: string[];
  endpoints: Array<{ type: string; url: string }>;
  rateLimit: { requestsPerSecond: number; delayMs: number };
  reachable?: boolean;
  diagnostics?: {
    dnsMs?: number;
    tcpMs?: number;
    tlsMs?: number;
    httpMs?: number;
    totalMs?: number;
    errorCode?: string;
  };
  notes?: string;
}

export interface CollectionOptions {
  year: number;
  months: number[];
  correlationId?: string;
  signal?: AbortSignal;
}

/**
 * Referência mínima do município passada aos adapters.
 * `ibgeCode` é o código IBGE de 7 dígitos — é a chave usada por fontes
 * nacionais (PNCP, SICONFI, IBGE) para filtrar por município sem depender
 * do nome da cidade. Adapters antigos ignoram os campos novos.
 */
export interface MunicipalityRef {
  city: string;
  state: string;
  ibgeCode?: string | null;
  cnpj?: string | null;
  /** CNPJs de outros órgãos municipais (fundos, câmara, autarquias). */
  organCnpjs?: string[];
  transparencyPortalUrl?: string | null;
}

export interface PortalAdapter {
  name: string;
  canHandle(url: string): boolean;
  discover(): Promise<PortalCapabilities>;
  collectProcurements(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<ProcurementData[]>;
  collectContracts(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<ContractData[]>;
  collectPayments(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<PaymentData[]>;
  /**
   * Opcionais: nem toda fonte publica servidores/folha. Folha municipal
   * NÃO vem do Portal da Transparência da CGU (que é do Executivo Federal);
   * vem do portal de cada município ou do TCE estadual. Adapters que não
   * têm essa fonte simplesmente não implementam estes métodos.
   */
  collectServants?(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<PublicServantData[]>;
  collectPayroll?(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<PayrollEntryData[]>;
}

export interface ProcurementData {
  processNumber?: string;
  year?: number;
  month?: number;
  modality?: string;
  modalityCode?: string;
  organ?: string;
  object?: string;
  publicationDate?: Date;
  biddingDate?: Date;
  status?: string;
  estimatedValue?: number;
  awardedValue?: number;
  /** Fornecedor vencedor, quando a fonte já traz (ex.: PNCP em contratos). */
  supplierName?: string;
  supplierDocument?: string;
  sourceUrl?: string;
  externalId?: string;
  rawData?: Record<string, unknown>;
  collectionMethod?: string;
  contentHash?: string;
}

export interface ContractData {
  contractNumber?: string;
  supplierId?: string;
  /** Nome/documento do fornecedor como veio da fonte; o worker resolve/upserta o Supplier. */
  supplierName?: string;
  supplierDocument?: string;
  organ?: string;
  object?: string;
  initialValue?: number;
  currentValue?: number;
  startDate?: Date;
  endDate?: Date;
  status?: string;
  /** Contrato em que o município recebe dinheiro (campo `receita` do PNCP). */
  isRevenue?: boolean;
  /** externalId da licitação de origem; o worker resolve o vínculo. */
  procurementExternalId?: string;
  sourceUrl?: string;
  externalId?: string;
  rawData?: Record<string, unknown>;
  collectionMethod?: string;
  contentHash?: string;
}

export interface PaymentData {
  supplierId?: string;
  supplierName?: string;
  supplierDocument?: string;
  contractId?: string;
  empenho?: string;
  paymentDate?: Date;
  description?: string;
  value?: number;
  organ?: string;
  sourceUrl?: string;
  externalId?: string;
  rawData?: Record<string, unknown>;
}

/** Servidor público como publicado pela fonte (portal municipal/TCE). */
export interface PublicServantData {
  name: string;
  /** CPF como publicado — normalmente mascarado (ex.: ***.123.456-**). Nunca tentar desmascarar. */
  documentMasked?: string;
  registration?: string; // matrícula
  role?: string; // cargo/função
  organ?: string; // órgão/unidade de lotação
  employmentType?: string; // vínculo: efetivo, comissionado, temporário, eletivo...
  admissionDate?: Date;
  status?: string; // ativo, inativo, pensionista...
  sourceUrl?: string;
  externalId?: string;
  rawData?: Record<string, unknown>;
}

/** Linha de remuneração de um servidor numa competência (mês/ano). */
export interface PayrollEntryData {
  servantName?: string;
  servantDocumentMasked?: string;
  servantRegistration?: string;
  servantExternalId?: string;
  year: number;
  month: number; // 1-12
  role?: string;
  organ?: string;
  employmentType?: string;
  grossAmount?: number; // remuneração bruta
  deductionsAmount?: number; // descontos obrigatórios + facultativos, como publicado
  netAmount?: number; // líquido
  sourceUrl?: string;
  externalId?: string;
  rawData?: Record<string, unknown>;
}
