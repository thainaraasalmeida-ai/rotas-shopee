import { streetKey, DEFAULT_REGION, inferPropertyType, normalizeStreet, splitStreetNumber, stripAccents } from '../domain/address';
import { parseLabelTokens, tokensToPackages } from '../domain/packages';
import type { ImportResult, Package, Stop } from '../domain/types';
import { validateImport } from './validate';

export type Field =
  | 'label' | 'tracking' | 'address' | 'number' | 'complement' | 'district'
  | 'city' | 'zip' | 'notes' | 'lat' | 'lng' | 'qty' | 'stop';

export const FIELD_LABEL: Record<Field, string> = {
  label: 'Nº do pacote / sequência',
  tracking: 'Código de rastreio',
  address: 'Endereço',
  number: 'Número',
  complement: 'Complemento',
  district: 'Bairro',
  city: 'Cidade',
  zip: 'CEP',
  notes: 'Observação',
  lat: 'Latitude',
  lng: 'Longitude',
  qty: 'Quantidade',
  stop: 'Parada (Shopee)',
};

// Sinônimos usados nas exportações da Shopee/SPX (pt/en) e planilhas comuns.
const SYNONYMS: Record<Field, string[]> = {
  label: ['sequence', 'sequencia', 'seq', 'ordem', 'n pacote', 'numero do pacote', 'etiqueta', 'pacote', 'package no', 'spx seq'],
  tracking: ['spx tn', 'tracking number', 'tracking', 'tn', 'codigo de rastreio', 'rastreio', 'order id', 'pedido', 'awb', 'id do pacote', 'shipment id'],
  address: ['destination address', 'endereco', 'address', 'logradouro', 'rua', 'endereco de entrega', 'endereco completo', 'delivery address'],
  number: ['numero', 'number', 'nro', 'n'],
  complement: ['complemento', 'complement', 'address line 2', 'apto'],
  district: ['bairro', 'neighborhood', 'district', 'neighbourhood'],
  city: ['cidade', 'city', 'municipio'],
  zip: ['cep', 'zipcode', 'zip code', 'zip', 'postal code', 'postcode'],
  notes: ['observacao', 'observacoes', 'obs', 'remark', 'remarks', 'nota', 'notes', 'instrucoes', 'referencia', 'ponto de referencia'],
  lat: ['latitude', 'lat'],
  lng: ['longitude', 'lng', 'lon', 'long'],
  qty: ['quantidade', 'qtd', 'qty', 'quantity', 'volumes'],
  stop: ['stop', 'parada', 'stop no', 'n parada'],
};

const norm = (s: unknown) => stripAccents(String(s ?? '')).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export type Mapping = Partial<Record<Field, number>>;

export function detectHeader(rows: unknown[][]): { headerRow: number; mapping: Mapping } {
  let best = { headerRow: 0, mapping: {} as Mapping, score: -1 };
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const mapping: Mapping = {};
    const cells = rows[r].map(norm);
    // 1º: correspondência exata; 2º: contém
    for (const pass of ['exact', 'contains'] as const) {
      (Object.keys(SYNONYMS) as Field[]).forEach((f) => {
        if (mapping[f] !== undefined) return;
        // percorre os sinônimos em ordem de prioridade (ex.: "SPX TN" antes de outros códigos)
        for (const syn of SYNONYMS[f]) {
          const idx = cells.findIndex((c, i) => c && !Object.values(mapping).includes(i) && (pass === 'exact' ? c === syn : syn.length > 3 && c.includes(syn)));
          if (idx >= 0) { mapping[f] = idx; break; }
        }
      });
    }
    const score = Object.keys(mapping).length + (mapping.address !== undefined ? 3 : 0);
    if (score > best.score) best = { headerRow: r, mapping, score };
  }
  return { headerRow: best.headerRow, mapping: best.mapping };
}

function cell(row: unknown[], idx: number | undefined): string {
  if (idx === undefined) return '';
  const v = row[idx];
  return v === null || v === undefined ? '' : String(v).trim();
}

/** Remove bairro/cidade/UF/CEP do fim de um endereço completo e devolve o restante como complemento. */
function parseFullAddress(full: string, extraDrop: string[] = []): { street: string; number: string; complement: string; zip?: string } {
  const zip = full.match(/\b\d{5}-?\d{3}\b/)?.[0];
  const parts = full.replace(/\b\d{5}-?\d{3}\b/, '').split(/\s*[,;]\s*|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  const { street, number } = splitStreetNumber(parts.slice(0, 2).join(', '));
  const rest = parts.slice(number ? 2 : 1).filter((p) => {
    const n = norm(p);
    return n && !/^bairro /.test(n) && !['bom retiro', 'ipatinga', 'mg', 'minas gerais', 'brasil', 'brazil', 'n a', 'na', 's n', ...extraDrop.map(norm)].includes(n);
  });
  return { street, number, complement: rest.join(', '), zip };
}

export function cleanStreet(street: string): { street: string; extra: string } {
  let st = street.trim();
  const extras: string[] = [];
  const bairro = st.match(/\s+bairro\s+.+$/i);
  if (bairro) st = st.slice(0, bairro.index).trim();
  const tail = st.match(/\s+(fundos|frente|casa\s*\w?|apto?\.?\s*\d+\w*|loja\s*\d*|s\/?n)$/i);
  if (tail) { extras.push(tail[1]); st = st.slice(0, tail.index).trim(); }
  return { street: st, extra: extras.join(', ') };
}

export function parseSheetRows(rows: unknown[][], fileName: string, override?: { headerRow: number; mapping: Mapping }): ImportResult & { headerRow: number; mapping: Mapping; headers: string[] } {
  const { headerRow, mapping } = override ?? detectHeader(rows);
  const headers = (rows[headerRow] ?? []).map((h) => String(h ?? ''));
  const byKey = new Map<string, Stop>();
  const byManifestStop = new Map<string, Stop[]>();
  const stops: Stop[] = [];
  const issues: ImportResult['issues'] = [];
  const noSeq: string[] = [];

  if (mapping.address === undefined) {
    issues.push({ level: 'erro', message: 'Não encontrei a coluna de endereço. Ajuste o mapeamento das colunas.' });
  }

  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;
    const addrCell = cell(row, mapping.address);
    if (!addrCell) {
      if (mapping.address !== undefined) issues.push({ level: 'erro', message: `Linha ${r + 1} sem endereço. Confira o arquivo antes de iniciar.` });
      continue;
    }

    let street: string, number: string, compFromAddr = '', zip = cell(row, mapping.zip) || undefined;
    if (mapping.number !== undefined && cell(row, mapping.number)) {
      street = addrCell.replace(/,\s*$/, '');
      number = cell(row, mapping.number);
    } else {
      const p = parseFullAddress(addrCell, [cell(row, mapping.district), cell(row, mapping.city)].filter(Boolean));
      street = p.street; number = p.number; compFromAddr = p.complement; zip = zip ?? p.zip;
    }
    // Limpa sobras no nome da rua ("Rua X Fundos", "R X Bairro Bom Retiro") e leva para o complemento.
    const cleaned = cleanStreet(street);
    street = cleaned.street;
    if (cleaned.extra) compFromAddr = [cleaned.extra, compFromAddr].filter(Boolean).join(', ');
    const complement = [cell(row, mapping.complement), compFromAddr].filter(Boolean).join(' · ');
    const notes = cell(row, mapping.notes);
    const address = {
      street, number,
      district: cell(row, mapping.district) || DEFAULT_REGION.district,
      city: cell(row, mapping.city) || DEFAULT_REGION.city,
      state: DEFAULT_REGION.state,
      zip,
      raw: addrCell,
    };
    const key = [streetKey(address), norm(address.district), norm(number) || `linha-${r}`].join('|');
    const manifestStop = cell(row, mapping.stop);
    const manifestKey = manifestStop && number && [manifestStop, streetKey(address), norm(number)].join('|');
    const lat = parseFloat(cell(row, mapping.lat).replace(',', '.'));
    const lng = parseFloat(cell(row, mapping.lng).replace(',', '.'));
    const hasGeo = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
    let stop = byKey.get(key);
    if (!stop && manifestKey && hasGeo) {
      const nearby = (byManifestStop.get(manifestKey) ?? []).filter(st => st.geo && Math.hypot((st.geo.lat-lat)*111320,(st.geo.lng-lng)*111320*Math.cos(lat*Math.PI/180)) <= 20);
      if (nearby.length === 1) {
        stop = nearby[0];
        const msg = `A parada ${manifestStop} tem o mesmo número de imóvel e bairros diferentes na planilha (${stop.original.district} / ${address.district}). Confira a entrada de cada pacote.`;
        stop.flags.push(msg);
        issues.push({ level: 'aviso', message: msg });
      }
    }
    if (!stop) {
      const id = `p${stops.length + 1}`;
      stop = {
        id, original: address, complement: '', notes: '', propertyType: 'desconhecido', propertyTypeSource: 'nenhum',
        packages: [], flags: [],
      };
      stops.push(stop);
    }
    byKey.set(key, stop);
    if (manifestKey && !byManifestStop.get(manifestKey)?.includes(stop)) byManifestStop.set(manifestKey,[...(byManifestStop.get(manifestKey) ?? []),stop]);
    // Pacotes desta linha
    const labelCell = cell(row, mapping.label);
    const tracking = cell(row, mapping.tracking);
    // Números soltos ("105 +1") viram "#105 +1"; o "+1" continua sendo pacote adicional sem número.
    const asTokens = /^[\s#+\d,;]+$/.test(labelCell) ? labelCell.replace(/([#+])\s+(?=\d)/g, '$1').replace(/(^|[\s,;])(\d{1,5})(?=$|[+\s,;])/g, '$1#$2') : '';
    const tokens = parseLabelTokens(asTokens);
    if (asTokens && ((asTokens.match(/\+/g) ?? []).length !== tokens.filter(t => t.kind === 'extra').length || tokens.some(t => t.kind === 'extra' && !t.value))) {
      issues.push({ level: 'erro', message: `Linha ${r+1}: confira os adicionais de ${labelCell}.` });
    }
    let pkgs: Package[];
    if (tokens.length) pkgs = tokensToPackages(tokens, `${stop.id}-r${r}`);
    else if (mapping.label !== undefined && /^[\s\-–—_.]*$/.test(labelCell)) {
      // Sequência vazia ou "-": pacote SEM número (equivale ao "+1"). Não inventamos número.
      pkgs = tokensToPackages([{ kind: 'extra', value: 1 }], `${stop.id}-r${r}`);
      noSeq.push(tracking || `linha ${r + 1}`);
    } else pkgs = [{ id: `${stop.id}-r${r}`, label: tracking || labelCell || `Linha ${r + 1}`, number: null, extra: false, status: 'pending' }];


    const qty = parseInt(cell(row, mapping.qty), 10);
    if (qty < pkgs.length || (labelCell.includes('+') && qty > pkgs.length && tokens.length)) {
      issues.push({ level: 'erro', message: `Linha ${r+1}: ${labelCell} indica ${pkgs.length} volume(s), mas a quantidade é ${qty}. Confira antes de separar.` });
    } else if (qty > pkgs.length) {
      const extra = tokensToPackages([{ kind: 'extra', value: qty - pkgs.length }], `${stop.id}-r${r}q`);
      pkgs.push(...extra);
      issues.push({ level: 'info', message: `Linha ${r + 1}: quantidade ${qty} — ${extra.length} pacote(s) adicional(is) sem número (+${extra.length}).` });
    }
    // Um rastreio da linha não identifica individualmente os adicionais.
    pkgs[0].tracking = tracking || undefined;
    pkgs.forEach(p => { p.complement = complement || undefined; p.manifestAddress = address; });
    stop.packages.push(...pkgs);
    if (complement && !stop.complement.split(' · ').includes(complement)) stop.complement = [stop.complement, complement].filter(Boolean).join(' · ');
    if (notes && !stop.notes.includes(notes)) stop.notes = [stop.notes, notes].filter(Boolean).join(' · ');

    if (!stop.geo && hasGeo) {
      stop.geo = { lat, lng, precision: 'shopee', verified: false, source: 'Planilha Shopee' };
    }
  }
  if (noSeq.length) issues.push({ level: 'aviso', message: `${noSeq.length} pacote(s) sem número de sequência na planilha (aparecem como "+1"): ${noSeq.join(', ')}.` });
  // Ordem: pela menor sequência de cada endereço (a Shopee põe os pacotes sem número no topo da planilha).
  // Endereço só com pacote sem número entra logo depois do vizinho mais próximo na mesma rua.
  const minSeq = (s: Stop) => Math.min(...s.packages.filter((p) => p.number !== null).map((p) => p.number as number));
  const numbered = stops.filter((s) => Number.isFinite(minSeq(s))).sort((a, b) => minSeq(a) - minSeq(b));
  const orphans = stops.filter((s) => !Number.isFinite(minSeq(s)));
  for (const o of orphans) {
    const st = normalizeStreet(o.original.street);
    const n = parseInt(o.original.number, 10) || 0;
    let best = -1, bd = Infinity;
    numbered.forEach((s, i) => {
      if (normalizeStreet(s.original.street) !== st) return;
      const d = Math.abs((parseInt(s.original.number, 10) || 0) - n);
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) numbered.splice(best + 1, 0, o); else numbered.push(o);
  }
  stops.splice(0, stops.length, ...numbered);
  // Coordenada idêntica para endereços diferentes = ponto aproximado da Shopee (não aponta o imóvel).
  const byCoord = new Map<string, Stop[]>();
  for (const s of stops) if (s.geo) {
    const k = `${s.geo.lat.toFixed(6)},${s.geo.lng.toFixed(6)}`;
    byCoord.set(k, [...(byCoord.get(k) ?? []), s]);
  }
  let shared = 0;
  for (const list of byCoord.values()) if (list.length > 1) for (const s of list) { s.geo!.precision = 'aproximado'; shared++; }
  if (shared) issues.push({ level: 'info', message: `${shared} endereço(s) diferentes receberam a mesma coordenada da Shopee — tratados como aproximados (o Waze abre pelo endereço). Fixe pelo GPS na porta para corrigir.` });
  if (mapping.stop !== undefined) {
    const shopeeStops = new Set(rows.slice(headerRow + 1).map((r) => cell(r, mapping.stop)).filter(Boolean)).size;
    if (shopeeStops && shopeeStops !== stops.length)
      issues.push({ level: 'info', message: `A Shopee agrupou em ${shopeeStops} paradas; o app separou por endereço (rua + número): ${stops.length} paradas.` });
  }
  for (const s of stops) {
    s.propertyType = inferPropertyType(`${s.complement} ${s.notes}`);
    s.propertyTypeSource = s.propertyType === 'desconhecido' ? 'nenhum' : 'inferido';
  }
  const result: ImportResult = { source: 'planilha', fileName, stops, groups: [], issues };
  result.issues = [...issues, ...validateImport(result)];
  return { ...result, headerRow, mapping, headers };
}

export async function readSheetFile(data: ArrayBuffer): Promise<unknown[][]> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(data, { type: 'array' });
  // Usa a aba com mais linhas
  let best: unknown[][] = [];
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, defval: '' });
    if (rows.length > best.length) best = rows;
  }
  return best;
}
