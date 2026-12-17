import { useEffect, useRef, useState } from 'react';
import { buildSnapshot, clearShare, createShare, loadShare, publishSnapshot, shareLink, type CaronaShare as Share } from '../../services/carona';
import { useStore } from '../../store/store';

/** Compartilha a parada atual, só leitura, com quem vai navegar (ex.: Thiago no Waze). */
export function CaronaShare() {
  const session = useStore((s) => s.session);
  const [share, setShare] = useState<Share | null>(() => (session ? loadShare(session.id) : null));
  const [status, setStatus] = useState('');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!share) return;
    const send = () => {
      const s = useStore.getState().session;
      if (!s || s.id !== share.sessionId) return;
      publishSnapshot(share, buildSnapshot(s))
        .then(() => setStatus('Atualizando o celular dele a cada baixa sua.'))
        .catch(() => setStatus('Sem conexão para atualizar agora. Tenta de novo na próxima baixa.'));
    };
    send();
    const unsub = useStore.subscribe(() => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(send, 400);
    });
    const heartbeat = window.setInterval(send, 60000);
    return () => { unsub(); window.clearInterval(heartbeat); window.clearTimeout(timer.current); };
  }, [share]);

  if (!session) return null;

  const start = async () => {
    const created = createShare(session.id);
    setShare(created);
    const link = shareLink(created);
    try {
      if (navigator.share) await navigator.share({ title: 'ShoSho · navegar comigo', text: 'Abre esse link para ver o endereço atual e navegar no Waze. Atualiza sozinho quando eu der baixa.', url: link });
      else { await navigator.clipboard.writeText(link); setStatus('Link copiado. Manda para o Thiago no WhatsApp.'); }
    } catch { setStatus('Link pronto aqui embaixo para copiar e mandar para o Thiago.'); }
  };
  const stop = async () => {
    if (share) {
      try { await publishSnapshot(share, buildSnapshot(session, true)); } catch { /* encerra mesmo assim */ }
    }
    clearShare();
    setShare(null);
    setStatus('Compartilhamento encerrado. O link antigo não recebe mais nada.');
  };

  return (
    <details className="box" open={!!share}>
      <summary><b>Thiago navegando comigo</b>{share ? ' · compartilhando' : ''}</summary>
      {share ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="small">Ele só vê o endereço atual, as próximas paradas e o botão do Waze. Quem dá baixa é você, e a tela dele atualiza sozinha.</div>
          <input readOnly value={shareLink(share)} onFocus={(e) => e.target.select()} aria-label="Link para o Thiago navegar" />
          <div className="row wrap">
            <button className="btn small" onClick={async () => { await navigator.clipboard.writeText(shareLink(share)); setStatus('Link copiado. Manda para o Thiago no WhatsApp.'); }}>Copiar link</button>
            <a className="btn small" href={shareLink(share)} target="_blank" rel="noopener noreferrer">Abrir tela do Thiago</a>
            <button className="btn small danger" onClick={stop}>Encerrar compartilhamento</button>
          </div>
          {status ? <div className="small" role="status">{status}</div> : null}
        </div>
      ) : (
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="small">Gera um link secreto para o Thiago só navegar no Waze pelo celular dele, enquanto você dá baixa no seu. Ele não muda nada na rota.</div>
          <button className="btn primary" onClick={start}>Compartilhar rota com o Thiago</button>
          {status ? <div className="small" role="status">{status}</div> : null}
        </div>
      )}
    </details>
  );
}
