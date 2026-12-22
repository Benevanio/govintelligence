import { api } from './api';

export type Availability = 'available' | 'not_collected' | 'not_published' | 'source_error' | 'no_national_source';

export interface Theme {
  key: string;
  label: string;
  status: Availability;
  reason: string | null;
  records: number;
  lastCollectedAt: string | null;
  source: { name: string; url: string } | null;
}

export interface SpendingItem {
  key: string;
  label: string;
  officialName?: string;
  description: string;
  value: number;
  percent: number;
  children?: Array<{ label: string; value: number }>;
}

export interface YearTotal {
  year: number;
  complete: boolean;
  untilMonth: number;
  total: number | null;
  stage: 'paid' | 'settled';
  perCapita: number | null;
}

export interface Overview {
  municipality: {
    id: string; city: string; state: string; stateName: string; ibgeCode: string | null;
    population: number | null; populationYear: number | null; officialSiteUrl: string | null;
  };
  spending: (YearTotal & { areaStage: 'paid' | 'settled'; topAreas: SpendingItem[] }) | null;
  contracts: { count: number; total: number | null; suppliers: number };
  procurements: { count: number };
  officials: { count: number };
  assets: { count: number };
  lastUpdate: { status: string | null; finishedAt: string | null };
  themes: Theme[];
}

export interface OfficialSource { report: string; url: string | null; collectedAt: string | null }

export interface Spending {
  years: Array<{ year: number; complete: boolean; untilMonth: number }>;
  selected: {
    year: number; complete: boolean; untilMonth: number; perCapita: number | null;
    totals: { paid: number | null; settled: number | null; committed: number | null };
    areaStage: 'paid' | 'settled'; areas: SpendingItem[]; natures: SpendingItem[] | null; source: OfficialSource;
  } | null;
  history: YearTotal[];
}

export interface Official {
  id: string; name: string; ballotName: string | null; office: string; party: string | null;
  electionYear: number; electionType: string | null; result: string; sourceUrl: string; collectedAt: string;
}

export interface Officials {
  term: { start: number; end: number } | null;
  branches: Array<{
    key: string; label: string; role: string; officials: Official[]; spendingLabel: string;
    spending: Array<{ year: number; untilMonth: number; stage: 'paid' | 'settled'; total: number | null }>;
  }>;
  byElectionDate: string | null;
  notice: string;
}

export interface AssetRecord {
  id: string; nature: string; assetType: string; description: string; quantity: string | null; unit: string | null;
  unitValue: string | null; totalValue: string | null; valueKind: string | null; isPriceRegistration: boolean;
  supplierName: string | null; organ: string | null; recordDate: string | null; matchedTerm: string | null;
  sourceUrl: string | null; collectedAt: string;
}

export interface Assets {
  declared: { year: number; movable: number | null; realEstate: number | null; source: OfficialSource } | null;
  equipmentSpending: Array<{ year: number; total: number }>;
  byNature: Record<string, number>;
  items: AssetRecord[];
  total: number; page: number; pages: number;
}

export interface Sanction {
  registry: string; type: string | null; organ: string | null; startDate: string | null; endDate: string | null;
  scope: string | null; sourceUrl: string | null;
}

export interface SupplierRow {
  id: string; name: string; document: string | null; contracts: number; total: number; percent: number;
  sanctions: Sanction[];
}

type Params = Record<string, string | number | undefined>;
const get = <T,>(path: string, params?: Params) => api.get<T>(`/citizen${path}`, { params }).then((r) => r.data);

export const citizenApi = {
  cities: (uf: string) => get<{ items: Array<{ ibgeCode: string; city: string }> }>(`/states/${uf}/municipalities`),
  overview: (ref: string) => get<Overview>(`/municipalities/${ref}`),
  spending: (ref: string, year?: number) => get<Spending>(`/municipalities/${ref}/spending`, { year }),
  organs: (ref: string, year?: number) =>
    get<{ items: Array<{ organ: string | null; contracts: number; total: number }> }>(`/municipalities/${ref}/organs`, { year }),
  suppliers: (ref: string, params: Params) =>
    get<{ items: SupplierRow[]; total: number; totalValue: number; page: number; pages: number }>(`/municipalities/${ref}/suppliers`, params),
  officials: (ref: string) => get<Officials>(`/municipalities/${ref}/officials`),
  assets: (ref: string, params: Params) => get<Assets>(`/municipalities/${ref}/assets`, params),
};
