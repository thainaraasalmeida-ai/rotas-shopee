import { useEffect, useState } from 'react';
import { subscribeSnapshots, type CaronaSnapshot } from '../../services/carona';

/** Tela de quem só navega: endereço atual, Waze e próximas paradas. Sem nenhum botão de baixa. */
export function NavigatorScreen({ topic, keyValue }: { topic: string; keyValue: string }) {
  const [snap, setSnap] = useState<CaronaSnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => subscribeSnapshots(topic, keyValue, (s) => { setSnap(s); setOffline(false); }, () => setOffline(true)), [topic, keyValue]);
  useEffect(() => {
    const t = window.setInterval(() => setTick((x) => x + 1), 15000);
    return () => window.clearInterval(t);
  }, []);

  if (!snap) {
    return (
      <div className="ss ss-body">
        <div className="ss-stop">
          <div className="ss-street">Esperando a rota…</div>
          <div className="ss-hood">Assim que a Thai compartilhar a parada atual, ela aparece aqui.</div>
        </div>
      </div>
    );
  }
  if (snap.ended || !snap.current) {
    return (
      <div className="ss ss-body">
        <div className="ss-stop">
          <div className="ss-street">Rota encerrada</div>
          <div className="ss-hood">{snap.done} de {snap.total} pacotes marcados. Obrigado pela carona!</div>
        </div>
      </div>
    );
  }
  const cur = snap.current;
  const ageMin = Math.max(0, Math.round((Date.now() - snap.at) / 60000));
  return (
    <div className="ss ss-body">
      <div className="ss-topline">
        <span>Parada <b>{cur.pos}</b> de {snap.totalStops}</span>
        <span>{snap.done}/{snap.total} pacotes</span>
      </div>
      <div className="ss-prog" style={{ marginBottom: 10 }}><div style={{ width: `${snap.total ? (snap.done / snap.total) * 100 : 0}%` }} /></div>
      <div className="ss-stop">
        <div className="ss-stop-top">
          {cur.bag ? <span className="ss-bag">Pegue na sacola {cur.bag}{cur.bagColor ? ` · ${cur.bagColor}` : ''}</span> : <span className="ss-bag">Próxima entrega</span>}
          <span className="ss-count">{cur.packages.length} pacote{cur.packages.length > 1 ? 's' : ''}</span>
        </div>
        <div className="ss-street">{cur.street}</div>
        <div className="ss-hood">{cur.district}</div>
        {cur.complement ? <div className="ss-pk-hint">{cur.complement}</div> : null}
        <div className="ss-pk">
          {cur.packages.map((p) => <button key={p} disabled>{p}</button>)}
        </div>
      </div>
      <div className="ss-actions">
        <a className="ss-btn nav" href={cur.waze} target="_blank" rel="noopener noreferrer">Navegar no Waze</a>
        <div className="ss-pk-hint" style={{ textAlign: 'center' }}>
          {offline ? 'Sem conexão agora: mostrando o último endereço recebido.' : ageMin < 1 ? 'Atualizado agora pela Thai.' : `Atualizado há ${ageMin} min pela Thai.`}
        </div>
      </div>
      {snap.next.length ? (
        <div className="ss-next">
          <div className="ss-next-h"><span>A seguir</span></div>
          {snap.next.map((n) => (
            <div className="ss-nrow" key={n.pos}>
              <span className="ss-nnum">{n.pos}</span>
              <span className="ss-ntext"><b>{n.street}</b><span>{n.district}{n.bag ? ` · Sacola ${n.bag}` : ''} · {n.packages.length} pacote{n.packages.length > 1 ? 's' : ''}</span></span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
