import { ShareOrder } from '../components/ShareOrder';
import { useEffect, useMemo, useRef, useState } from 'react';
import { effectiveAddress, formatAddress } from '../../domain/address';
import { colorOf, groupColorKey } from '../../domain/colors';
import { importedPlan } from '../../optimize/plan';
import { computeDividerSides, dividerCache, geocodeAll, optimizeRoute, type Progress } from '../../services/pipeline';
import { bulkStart, canPrepareBags, groupOfStop, orderedStops, useStore } from '../../store/store';
import { fmtMin, MethodBanner } from '../components/common';
import { MapView, type MapMarker } from '../components/MapView';
import { StopEditor } from '../components/StopEditor';
import { StartPicker } from '../components/StartPicker';

export function RouteScreen({ onBuilt }: { onBuilt?: () => void } = {}) {
  const { session, settings, setSettings, setPlan } = useStore();
  const s = session!;
  const [progress, setProgress] = useState<Progress | null>(null);
  const [log, setLog] = useState<{ cls: string; text: string }[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [guard, setGuard] = useState(false);
  const [position,setPosition] = useState<GeolocationPosition>();
  const [gpsMessage,setGpsMessage] = useState('');
  const bulk = bulkStart(s);
  const [picking, setPicking] = useState(!s.start);
  useEffect(() => {
    if (!settings.useGpsStart || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(p => {setPosition(p);setGpsMessage('');},() => setGpsMessage('GPS sem sinal ou permissão.'),{enableHighAccuracy:true,maximumAge:10000,timeout:12000});
    return () => navigator.geolocation.clearWatch(id);
  },[settings.useGpsStart]);
  const fixedOrder = s.source === 'pdf' && s.plan.method === 'importado';

  const stops = orderedStops(s);
  const located = stops.filter((x) => x.geo);
  const precise = located.filter((x) => x.geo!.verified || x.geo!.precision === 'numero' || x.geo!.precision === 'shopee');
  const missing = stops.filter((x) => !x.geo);
  const streetOnly = located.filter((x) => !x.geo!.verified && x.geo!.precision === 'rua');

  const say = (cls: string, text: string) => setLog((l) => [...l, { cls, text }]);

  const run = async (what: 'geo' | 'opt' | 'build') => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setLog([]);
    try {
      if (what === 'build') {
        if (!s.start && !bulk) throw new Error('Confirme de onde você vai sair.');
        if (stops.some(x => !x.geo)) {
          try {
            const r = await geocodeAll(setProgress, ac.signal);
            if (r.failed) say('warn', `${r.failed} endereço(s) sem localização vão para o fim da rota. Corrija ou marque no mapa quando puder; as sacolas montam mesmo assim.`);
          } catch(e) {
            if (!bulk?.geo || located.length < 2 || ac.signal.aborted) throw e;
            say('warn', 'Confira os endereços sem localização no fim da rota.');
          }
        }
        ac.signal.throwIfAborted();
        try { setProgress({ step: 'Buscando a avenida divisora no mapa', done: 0, total: 1 }); say('info', await computeDividerSides(ac.signal)); }
        catch (e) { say('warn', `Não consegui buscar a avenida divisora (${(e as Error).message}). A rota segue sem essa penalidade.`); }
        ac.signal.throwIfAborted();
        if (useStore.getState().session?.id !== s.id) return;
        const { plan } = await optimizeRoute(setProgress, ac.signal, s.start);
        if (s.start) say('ok', `Rota pronta a partir de ${s.start.label}: ${fmtMin(plan.firstSeconds)} até a primeira entrega, ${fmtMin(plan.totalSeconds)} ao volante no total.`);
        onBuilt?.();
      } else if (what === 'geo') {
        const r = await geocodeAll(setProgress, ac.signal);
        say(r.failed ? 'warn' : 'ok', `${r.ok} endereço(s) localizado(s)${r.failed ? `, ${r.failed} não encontrado(s) — corrija ou marque no mapa` : ''}.`);
      } else {
        let start: { lat: number; lng: number; label?: string } | undefined = s.start;
        if (!start && settings.useGpsStart) {
          start = navigator.geolocation ? await new Promise((res) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(undefined), { timeout: 10000 })) : undefined;
          say(start ? 'info' : 'warn', start ? 'Partida: sua localização atual.' : 'GPS indisponível; a rota começa pela parada mais conveniente.');
        }
        try {
          setProgress({ step: 'Buscando a avenida divisora no mapa', done: 0, total: 1 });
          say('info', await computeDividerSides(ac.signal));
        } catch (e) {
          say('warn', `Não consegui buscar a avenida divisora (${(e as Error).message}). A rota segue sem essa penalidade.`);
        }
        const { plan } = await optimizeRoute(setProgress, ac.signal, start);
        say(plan.method === 'malha-viaria' ? 'ok' : 'warn', `Rota pronta: ${plan.groups.length} grupos, deslocamento estimado ${fmtMin(plan.totalSeconds)}${plan.importedSeconds ? ` (ordem do arquivo: ${fmtMin(plan.importedSeconds)})` : ''}.`);
      }
    } catch (e) {
      if (!ac.signal.aborted) say('err', (e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  useEffect(() => {
    if (!bulk || s.plan.method !== 'importado' || s.plan.order.length < 2) return;
    const timer = window.setTimeout(() => { void run('build'); }, 0);
    return () => window.clearTimeout(timer);
  }, [s.id]);
  useEffect(() => () => abort.current?.abort(), []);

  const markers: MapMarker[] = useMemo(
    () => {
      const pins: MapMarker[] = stops.filter((x) => x.geo).map((x) => {
        const g = groupOfStop(s, x.id);
        return {
          id: x.id,
          lat: x.geo!.lat,
          lng: x.geo!.lng,
          color: g ? colorOf(g.colorKey).bg : '#888',
          text: canPrepareBags(s) ? String(s.plan.order.indexOf(x.id) + 1) : '•',
          dashed: !x.geo!.verified && x.geo!.precision === 'rua',
          popup: `${x.packages.map((p) => p.label).join(' ')} · ${formatAddress(effectiveAddress(x), false)}`,
        };
      });
      if (settings.useGpsStart && position && !gpsMessage) pins.push({id:'gps',lat:position.coords.latitude,lng:position.coords.longitude,color:'#1467a6',text:'GPS',popup:'Sua posição atual'});
      return pins;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.plan, s.stops,settings.useGpsStart,position,gpsMessage],
  );
  const path = useMemo(() => markers.filter(m => m.id !== 'gps').map((m) => [m.lat, m.lng] as [number, number]), [markers]);
  const divider = useMemo(() => dividerCache?.lines.map((l) => l.map((p) => [p.lat, p.lng] as [number, number])), [s.plan]);

  return (
    <div className="screen">
      {!canPrepareBags(s) && <div className="box stack">
        <b>Aguarde a rota antes de separar as sacolas.</b>
        {bulk && <><span>Primeira entrega automática · {bulk.packages.length} volumes em {formatAddress(effectiveAddress(bulk))}. Depois vêm as entregas próximas.</span>
          {!s.start && <button className="ss-btn go" disabled={!!progress} onClick={() => run('build')}>Calcular a partir dessa entrega</button>}</>}
      </div>}
      {picking && !progress ? <StartPicker onConfirmed={() => setPicking(false)} /> : s.start ? <div className="ss-built">
        <div className="ss-start-line"><b>Saída:</b> {s.start.label} <button className="ss-linkbtn" onClick={() => setPicking(true)}>Trocar</button></div>
        {(() => {
          const count = new Map<string, { label: string; value: string; n: number }>();
          for (const st of stops) { const raw = (effectiveAddress(st).district || '').trim(); if (!raw) continue; const k = raw.toLowerCase().split(/\s+/)[0]; const e = count.get(k); if (e) { e.n++; if (raw.length < e.label.length) e.label = raw; } else count.set(k, { label: raw, value: raw.split(/\s+/)[0], n: 1 }); }
          const opts = [...count.values()].sort((a, b) => b.n - a.n);
          return opts.length > 1 ? <label className="ss-start-save">Começar por este bairro (comércio que fecha cedo)
            <select value={s.firstDistrict ?? ''} onChange={e => useStore.getState().setFirstDistrict(e.target.value || undefined)}>
              <option value="">Não — a ShoSho escolhe a melhor ordem</option>
              {opts.map(o => <option key={o.value} value={o.value}>{o.label.replace(/^./, c => c.toUpperCase())} ({o.n} paradas)</option>)}
            </select></label> : null;
        })()}
        <button className="ss-btn go" disabled={!!progress} onClick={() => run('build')}>Calcular rota e montar sacolas</button>
      </div> : null}
      <h2>Seu trajeto</h2>
      <ShareOrder s={s}/>
      <MethodBanner method={s.plan.method} stale={s.plan.stale} />
      <div className="stats">
        <div><big>{located.length}/{stops.length}</big>localizadas</div>
        <div><big>{precise.length}</big>no número/conferidas</div>
        <div><big>{streetOnly.length}</big>só pela rua</div>
        <div><big>{fmtMin(s.plan.totalSeconds)}</big>deslocamento</div>
      </div>
      {s.plan.importedSeconds && s.plan.totalSeconds ? (
        <div className="info">Mesma matriz de tempos: ordem do arquivo {fmtMin(s.plan.importedSeconds)} × otimizada {fmtMin(s.plan.totalSeconds)}.</div>
      ) : null}
      {s.plan.method === 'malha-viaria' && !s.plan.stale && s.plan.totalSeconds !== undefined && stops.every(st => st.packages.every(pkg => pkg.status === 'pending')) && <div className="box">
        <b>Seu limite de 4 horas</b>
        <p>Com {fmtMin(s.plan.totalSeconds)} ao volante e 20 min reservados para imprevistos, {s.plan.totalSeconds < 220*60 ? `sobram em média ${((220-s.plan.totalSeconds/60)/stops.length).toLocaleString('pt-BR',{maximumFractionDigits:1})} min por parada para estacionar, achar os volumes e entregar.` : 'a direção já ocupa o tempo disponível.'}</p>
        <div className="small muted">Simulação antes da saída. Uma coleta grande usa parte dessa margem de atendimento. Some o trajeto até a primeira parada se calculou sem GPS, e a volta se fizer parte do seu turno.</div>
      </div>}

      <div className="stack">
        {!s.start && !bulk && !canPrepareBags(s) ? <div className="ss-warnline">Próximo passo: confirme acima de onde vai sair. Depois toque em “Calcular rota e montar sacolas”.</div> : null}
        <details className="ss-more"><summary>Opções avançadas</summary>
          <button className="btn" disabled={!!progress} onClick={() => run('geo')}>Localizar endereços no mapa {missing.length ? `(${missing.length} faltando)` : '✔'}</button>
          <button className="btn" disabled={!!progress || located.length < 2} onClick={() => (fixedOrder ? setGuard(true) : run('opt'))}>Recalcular sem ponto de saída</button>
        </details>
        {fixedOrder ? <div className="info small">Recalcular reorganiza as paradas pendentes e mantém os grupos de separação do PDF.</div> : null}
        {progress ? (
          <div className="info">
            {progress.step}{progress.total > 1 ? ` — ${progress.done}/${progress.total}` : '…'}
            <button className="btn small" onClick={() => abort.current?.abort()}>Cancelar</button>
          </div>
        ) : null}
        {log.map((l, i) => <div key={i} className={l.cls}>{l.text}</div>)}
        {s.plan.notes.map((n, i) => <div key={i} className="muted small">• {n}</div>)}
      </div>

      <details className="box">
        <summary>Ajustes da otimização</summary>
        <div className="maprow"><span>Grupos comuns (fora os pontos de coleta)</span>
          <input type="number" min={1} max={12} value={settings.groupCount} onChange={(e) => setSettings({ groupCount: Math.max(1, Math.min(12, parseInt(e.target.value, 10) || 1)) })} />
        </div>
        <div className="maprow"><span>Ponto de coleta a partir de (pacotes no mesmo endereço)</span>
          <input type="number" min={2} max={200} value={settings.collectionThreshold} onChange={(e) => { setSettings({ collectionThreshold: Math.max(2, parseInt(e.target.value, 10) || 10) }); useStore.getState().applyAutoSpecials(); }} />
        </div>
        <div className="maprow"><span>Avenida divisora</span>
          <input value={settings.dividerName} onChange={(e) => setSettings({ dividerName: e.target.value })} />
        </div>
        <label className="maprow"><span>Considerar avenida divisora</span><input type="checkbox" checked={settings.dividerEnabled} onChange={(e) => setSettings({ dividerEnabled: e.target.checked })} /></label>
        <label className="maprow"><span>Partir da minha localização</span><input type="checkbox" checked={settings.useGpsStart} onChange={(e) => setSettings({ useGpsStart: e.target.checked })} /></label>
        <div className="maprow"><span>Servidor OSRM</span>
          <input value={settings.osrmUrl} onChange={(e) => setSettings({ osrmUrl: e.target.value })} />
        </div>
        <button className="btn" onClick={() => setPlan(importedPlan(Object.values(s.stops).sort((a, b) => s.importedOrder.indexOf(a.id) - s.importedOrder.indexOf(b.id)), s.source === 'pdf' ? rebuildImportedGroups(s) : [], settings.groupCount, Object.keys(s.specials ?? {})))}>
          Voltar para a ordem do arquivo
        </button>
      </details>

      {markers.length ? <MapView markers={markers} path={canPrepareBags(s) ? path : []} divider={divider} onMarkerClick={id => {if (id !== 'gps') setEditing(id);}} /> : <div className="muted">O mapa aparece depois de localizar os endereços.</div>}
      {settings.useGpsStart && <div className="small muted">{gpsMessage || (position ? `GPS atualizado às ${new Date(position.timestamp).toLocaleTimeString('pt-BR')} · precisão ±${Math.round(position.coords.accuracy)} m` : 'Aguardando posição do iPhone…')}</div>}
      <div className="muted small">Marcador tracejado = localizado só pela rua. Toque para corrigir ou marcar a posição exata.</div>

      {located.length && (missing.length || streetOnly.length) ? (
        <div className="stack">
          <h3>Conferir localização</h3>
          {[...missing, ...streetOnly].map((x) => (
            <button key={x.id} className="next-row" onClick={() => setEditing(x.id)}>
              <span className="small">{x.packages.map((p) => p.label).join(' ')}</span>
              <span className="small">{formatAddress(effectiveAddress(x), false)} — {x.geo ? 'só a rua' : 'não localizado'}</span>
            </button>
          ))}
        </div>
      ) : null}
      {guard ? (
        <div className="modal-bg" onClick={() => setGuard(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Mudar a ordem do PDF?</h3>
            <p>Recalcular a sequência das entregas pendentes? Cada pacote continua no grupo do PDF.</p>
            <div className="row"><button className="btn" onClick={() => setGuard(false)}>Cancelar (manter ordem do PDF)</button><button className="btn danger" onClick={() => { setGuard(false); run('opt'); }}>Otimizar mesmo assim</button></div>
          </div>
        </div>
      ) : null}
      {editing ? <StopEditor stopId={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function rebuildImportedGroups(s: NonNullable<ReturnType<typeof useStore.getState>['session']>) {
  const byGroup = new Map<number, string[]>();
  for (const id of s.importedOrder) {
    const g = s.stops[id].importedGroup;
    if (g === undefined) continue;
    byGroup.set(g, [...(byGroup.get(g) ?? []), id]);
  }
  return [...byGroup].map(([index, stopIds]) => ({ index, colorKey: groupColorKey(index), name: s.importedGroupNames[index], stopIds }));
}
