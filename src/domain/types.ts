// Modelo de domínio. Independente de UI e de armazenamento,
// para permitir trocar localStorage por banco de dados no futuro.

export type PackageStatus = 'pending' | 'delivered' | 'failed' | 'rescheduled';

export interface Package {
  id: string;
  /** Rótulo exibido: "#113" ou "+1" (pacote adicional sem número). */
  label: string;
  /** Número da etiqueta, quando existe. Pacotes "+N" não têm número. */
  number: number | null;
  /** true para pacotes indicados como +1, +2... */
  extra: boolean;
  /** Código de rastreio (planilha), quando disponível. */
  tracking?: string;
  trackingSuffix?: string;
  manifestAddress?: Address;
  rescheduledFor?: string;
  /** Complemento específico deste pacote (planilha). */
  complement?: string;
  status: PackageStatus;
  shopeeClosed?: boolean;
  /** Conferência física na separação (não tem relação com entrega). */
  separated?: boolean;
  failReason?: string;
  updatedAt?: number;
}

export type PropertyType = 'casa' | 'predio' | 'comercio' | 'desconhecido';

export interface Address {
  street: string;
  number: string;
  district?: string;
  city?: string;
  state?: string;
  zip?: string;
  /** Linha completa como veio do arquivo. */
  raw: string;
}

export type GeoPrecision = 'shopee' | 'numero' | 'rua' | 'aproximado' | 'manual' | 'gps';

export interface GeoPoint {
  lat: number;
  lng: number;
  precision: GeoPrecision;
  /** Coordenada conferida pelo entregador (manual ou GPS na porta). */
  verified: boolean;
  source: string;
  displayName?: string;
}

export interface Stop {
  id: string;
  /** Endereço original da Shopee — nunca é alterado. */
  original: Address;
  /** Correção manual (se houver). Prevalece sobre o original para localizar e rotear. */
  corrected?: Address;
  correctionNote?: string;
  complement: string;
  notes: string;
  propertyType: PropertyType;
  /** 'informado' = veio do arquivo/inferido do texto; 'confirmado' = conferido pelo entregador. */
  propertyTypeSource: 'inferido' | 'confirmado' | 'nenhum';
  packages: Package[];
  geo?: GeoPoint;
  /** Grupo/ordem do arquivo importado (PDF), preservados para comparação. */
  importedGroup?: number;
  importedSeq?: number;
  /** Lado da avenida divisora (+1/-1), calculado após geocodificar. */
  dividerSide?: number;
  /** Alertas detectados na importação (ex.: divergência de endereço citada na observação). */
  flags: string[];
}

export interface Group {
  index: number; // 1..N
  colorKey: string;
  name?: string; // ex.: "Norte" (do PDF)
  stopIds: string[];
  /** Grupo exclusivo de um ponto de coleta (um único endereço). */
  special?: 'auto' | 'manual';
}

export type RouteMethod = 'importado' | 'linha-reta' | 'malha-viaria';

export interface RoutePlan {
  method: RouteMethod;
  /** A divisão física foi feita sobre a sequência de carro calculada. */
  bagsByRoute?: boolean;
  walkLoop?: { base: string; ids: string[] };
  /** Ordem global das paradas. Os grupos são fatias contíguas desta ordem. */
  order: string[];
  groups: Group[];
  createdAt: number;
  /** Tempo estimado de deslocamento (s), quando calculado por matriz. */
  totalSeconds?: number;
  /** Tempo da ordem importada medido na mesma matriz, para comparação. */
  importedSeconds?: number;
  notes: string[];
  /** true quando endereços foram corrigidos depois do cálculo. */
  stale?: boolean;
  /** Ponto de saída usado no cálculo (estacionamento onde organiza os pacotes ou GPS). */
  start?: { lat: number; lng: number; label: string };
  /** Tempo de carro da saída até a primeira entrega (s). */
  firstSeconds?: number;
  /** Decisões automáticas nas transições entre bairros: atender na chegada ou na saída. */
  regionChecks?: RegionCheck[];
  /** Tempo de carro até cada parada, a partir da anterior na sequência (s). */
  legSeconds?: Record<string, number>;
}

export type IssueLevel = 'erro' | 'aviso' | 'info';
export interface ImportIssue {
  level: IssueLevel;
  message: string;
}

export interface ImportResult {
  source: 'pdf' | 'planilha';
  fileName: string;
  title?: string;
  stops: Stop[];
  groups: Group[]; // grupos do arquivo (PDF) ou vazio
  issues: ImportIssue[];
  declared?: { packages?: number; stops?: number };
}

export interface AuditEntry {
  at: number;
  kind: 'saiu-com-pendencia' | 'atravessou-com-pendencia' | 'nao-entregue' | 'pulou' | 'correcao' | 'pacote' | 'baixa' | 'desvio' | 'recalculo';
  packageId?: string;
  stopId: string;
  justification: string;
  pendingStopIds: string[];
}

export interface RegionCheck {
  stopId: string;
  district: string;
  nextId?: string;
  nextDistrict?: string;
  /** rota inteira com a parada na saída do bairro */
  exit: { seconds: number; meters: number; repeats: number };
  /** rota inteira com a parada na chegada ao bairro */
  arrival: { seconds: number; meters: number; repeats: number };
  chosen: 'saida' | 'chegada';
  position: number;
}
