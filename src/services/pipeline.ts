import { addressKey, effectiveAddress, normalizeStreet } from '../domain/address';
import type { GeoPoint, RoutePlan, Stop } from '../domain/types';
import { optimizedPlan, type PlanOptions } from '../optimize/plan';
import { bulkStart, inProgress, isPending, orderedStops, useStore } from '../store/store';
import { fetchDivider, sideOf } from './divider';
import { nominatim } from './geocoding/nominatim';
import type { GeocodingProvider } from './geocoding/types';
import { moveToDistrictExit } from '../optimize/districtExit';
import { osrmProvider } from './routing/osrm';
import type { LatLng, TravelMatrix } from './routing/types';

export interface Progress {
  step: string;
  done: number;
  total: number;
}

/** Localiza todas as paradas sem coordenada (usa conferidas > cache > geocodificador). */
export async function geocodeAll(onProgress: (p: Progress) => void, signal?: AbortSignal, provider: GeocodingProvider = nominatim) {
  const st = useStore.getState();
  const s = st.session;
  if (!s) return { ok: 0, failed: 0 };
  const stops = Object.values(s.stops).filter((x) => !x.geo);
  let ok = 0, failed = 0, i = 0;
  for (const stop of stops) {
    if (signal?.aborted) break;
    onProgress({ step: 'Localizando endereços', done: i, total: stops.length });
    const key = addressKey(effectiveAddress(stop));
    const verified = useStore.getState().verifiedGeo[key];
    let geo: GeoPoint | null | undefined = verified ?? useStore.getState().geoCache[key];
    if (geo === undefined) {
      try {
        geo = await provider.geocode(effectiveAddress(stop), signal);
        useStore.getState().cacheGeo(key, geo);
      } catch (e) {
        if (signal?.aborted) break;
        throw new Error(`Falha ao consultar o geocodificador (${(e as Error).message}). Verifique a internet.`);
      }
    }
    if (geo) { useStore.getState().setGeo(stop.id, geo); ok++; } else failed++;
    i++;
  }
  onProgress({ step: 'Localizando endereços', done: stops.length, total: stops.length });
  return { ok, failed };
}

/** Calcula o lado da avenida divisora para cada parada localizada. */
export async function computeDividerSides(signal?: AbortSignal): Promise<string> {
  const { session, settings, updateStop } = useStore.getState();
  dividerCache = null;
  for (const stop of Object.values(session?.stops ?? {})) {
    if (stop.dividerSide !== undefined) updateStop(stop.id, { dividerSide: undefined });
  }
  if (!session || !settings.dividerEnabled || !settings.dividerName.trim()) return 'Avenida divisora desativada.';
  const located = Object.values(session.stops).filter((s) => s.geo);
  if (!located.length) return 'Sem paradas localizadas.';
  const lats = located.map((s) => s.geo!.lat), lngs = located.map((s) => s.geo!.lng);
  const div = await fetchDivider(settings.dividerName, { s: Math.min(...lats), n: Math.max(...lats), w: Math.min(...lngs), e: Math.max(...lngs) }, signal);
  signal?.throwIfAborted();
  if (useStore.getState().session?.id !== session.id || useStore.getState().settings.dividerName !== settings.dividerName || !useStore.getState().settings.dividerEnabled) throw new Error('A configuração da rota mudou.');
  if (!div) return `Não encontrei "${settings.dividerName}" no mapa desta região.`;
  for (const s of located) {
    const onAvenue = normalizeStreet(effectiveAddress(s).street) === normalizeStreet(settings.dividerName);
    updateStop(s.id, { dividerSide: onAvenue ? undefined : sideOf(s.geo!, div) || undefined });
  }
  dividerCache = div;
  return `Avenida divisora: ${settings.dividerName} (${div.lines.length} trecho(s) no mapa).`;
}
export let dividerCache: Awaited<ReturnType<typeof fetchDivider>> = null;

function runInWorker(stops: Stop[], located: Stop[], matrix: TravelMatrix, opts: PlanOptions): Promise<RoutePlan> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../optimize/worker.ts', import.meta.url), { type: 'module' });
    } catch {
      // Sem suporte a worker: roda na thread principal
      resolve(optimizedPlan(stops, located, matrix, opts));
      return;
    }
    worker.onmessage = (e) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.plan);
      else reject(new Error(e.data.error));
    };
    worker.onerror = () => {
      worker.terminate();
      try { resolve(optimizedPlan(stops, located, matrix, opts)); } catch (err) { reject(err); }
    };
    worker.postMessage({ stops, located, matrix, opts });
  });
}

/** Matriz de tempos pela malha viária e otimização global. */
export async function optimizeRoute(onProgress: (p: Progress) => void, signal?: AbortSignal, start?: LatLng & { label?: string }, first?: string, apply = true, nearby?: (stops:Stop[], seconds:number[], meters?:number[])=>void): Promise<{ plan: RoutePlan }> {
  const { session, settings, setPlan } = useStore.getState();
  if (!session) throw new Error('Nenhuma rota importada.');
  signal?.throwIfAborted();
  const all = orderedStops(session);
  const stops = all.filter(isPending);
  const located = stops.filter((s) => s.geo);
  // Parada sem localização não trava a rota: ela vai para o fim e fica avisada nas notas do plano.
  if (located.length < (nearby ? 1 : 2)) throw new Error('Localize os endereços antes de otimizar (mínimo 2 paradas com localização).');
  const points: LatLng[] = located.map((s) => ({ lat: s.geo!.lat, lng: s.geo!.lng }));
  if (start) points.push({ lat: start.lat, lng: start.lng });

  onProgress({ step: 'Consultando tempos de carro pela malha viária', done: 0, total: 1 });
  let matrix: TravelMatrix;
  try {
    matrix = await osrmProvider(settings.osrmUrl).matrix(points, signal);
  } catch (e) {
    signal?.throwIfAborted();
    throw new Error(`Serviço de rotas indisponível (${(e as Error).message}). A ordem atual foi mantida. Você pode seguir o plano salvo e recalcular quando a conexão voltar.`);
  }
  let fromStart: number[] | undefined;
  let fromStartMeters: number[] | undefined;
  if (start) {
    const si = points.length - 1;
    fromStart = matrix.durations[si].slice(0, si);
    fromStartMeters = matrix.distances?.[si]?.slice(0, si);
    nearby?.(located, fromStart, fromStartMeters);
    matrix = { ...matrix, durations: matrix.durations.slice(0, si).map((r) => r.slice(0, si)) };
  }
  onProgress({ step: 'Otimizando a sequência de todas as paradas', done: 0, total: 1 });
  const bulk = !first && !nearby ? bulkStart(session) : undefined;
  if (bulk && !bulk.geo) throw new Error('Localize o endereço de maior volume no mapa antes de montar as sacolas.');
  const plan = await runInWorker(stops, located, matrix, { bulkStart: bulk?.id, groupCount: settings.groupCount, importedOrder: session.importedOrder, fromStart, fromStartMeters, firstDistrict: nearby ? undefined : session.firstDistrict, first, last:session.pinnedLast, exclude: Object.keys(session.specials ?? {}) });
  signal?.throwIfAborted();
  const latest = useStore.getState().session;
  if (latest !== session || useStore.getState().settings !== settings) throw new Error('A rota mudou durante o cálculo. Recalcule as pendências.');
  if (start) { plan.start = { lat: start.lat, lng: start.lng, label: start.label ?? 'Posição atual' }; plan.notes.unshift(`Saída: ${plan.start.label}. O trajeto até a primeira entrega entrou no cálculo.`); }
  // Respeita as paradas marcadas para a saída do bairro em qualquer recálculo.
  for (const id of session.exitOfDistrict ?? []) {
    if (!session.stops[id] || !isPending(session.stops[id]) || (nearby && (id===first || session.pinnedLast?.includes(id)))) continue;
    const moved = moveToDistrictExit(plan.order, plan.groups, session.stops, id);
    if (moved?.changed) { plan.order = moved.order; plan.groups = moved.groups; }
  }
  if (nearby) {
    const end=new Set(session.pinnedLast);
    const skipped=new Set(session.skipped);
    const priority=(id:string)=>(end.has(id)?2:0)+(skipped.has(id)?1:0);
    plan.order.sort((a,b)=>priority(a)-priority(b));
    if(first && !end.has(first)) plan.order=[first,...plan.order.filter(id=>id!==first)];
    const indices=plan.order.map(id=>located.findIndex(st=>st.id===id));
    if(new Set(indices).size!==located.length || indices.includes(-1) || indices.length!==located.length) throw new Error('Confira a sequência das paradas.');
    const legs=indices.map((n,i)=>i?matrix.durations[indices[i-1]][n]:fromStart?.[n]??0);
    plan.totalSeconds=legs.reduce((a,b)=>a+b,0);
    plan.firstSeconds=legs[0];
    plan.legSeconds=Object.fromEntries(plan.order.map((id,i)=>[id,legs[i]]));
  }
  const completed = all.filter(stop => !isPending(stop));
  plan.order = [...completed.map(stop => stop.id), ...plan.order];
  if (inProgress(session) || (nearby && session.plan.groups.length)) {
    plan.groups = session.plan.groups;
  }
  if (!apply) { onProgress({ step: 'Prévia pronta', done: 1, total: 1 }); return { plan }; }
  setPlan(plan);
  onProgress({ step: 'Concluído', done: 1, total: 1 });
  return { plan: useStore.getState().session!.plan };
}
