import { ShareOrder } from '../components/ShareOrder';
import { dayReport } from '../../audit/day';
import { autoBackupText, backupText } from '../../store/persistence';
import { shiftTimes } from '../components/GoalLine';
import { physicalBag } from '../../store/store';
import { colorOf } from '../../domain/colors';
import { useState } from 'react';
import { effectiveAddress, formatAddress } from '../../domain/address';
import { orderedStops, useStore } from '../../store/store';
import { Modal } from '../components/common';

const KIND: Record<string, string> = {
  'saiu-com-pendencia': 'Saiu da rua com pendência',
  'atravessou-com-pendencia': 'Atravessou a avenida com pendência',
  'nao-entregue': 'Não entregue',
  pulou: 'Pulou',
  correcao: 'Correção de endereço',
  pacote: 'Situação física do pacote',
  baixa: 'Registro manual de baixa',
};

function nextBusinessDay() { const d = new Date(); do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); return d.toISOString().slice(0, 10); }
function nextBusinessDayLabel() { return new Date(nextBusinessDay() + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long' }); }

export function ReportScreen() {
  const { session, clearSession } = useStore();
  const s = session!;
  const [copied, setCopied] = useState('');
  const [confirm, setConfirm] = useState(false);
  const stops = orderedStops(s);
  const pk = stops.flatMap((x) => x.packages.map((p) => ({ ...p, stop: x })));
  const delivered = pk.filter((p) => p.status === 'delivered');
  const failed = pk.filter((p) => p.status === 'failed');
  const pending = pk.filter((p) => p.status === 'pending');
  const scheduled = pk.filter(p => p.status === 'rescheduled');
  const closed = pk.filter(pkg => pkg.shopeeClosed);
  const outstanding = closed.filter(pkg => pkg.status !== 'delivered');

  const copy = async () => {
    const data = JSON.stringify({ exportadoEm: new Date().toISOString(), sessao: s }, null, 2);
    try { await navigator.clipboard.writeText(data); setCopied('Dados copiados (JSON).'); } catch { setCopied('O navegador bloqueou a cópia.'); }
  };
  const copySummary = async () => {
    const lines = [
      `${s.title ?? s.fileName}`,
      ...dayReport(s),
      ...outstanding.map(pkg => `Baixa sem entrega física: ${pkg.label} — ${formatAddress(effectiveAddress(pkg.stop), false)}`),
      ...scheduled.map(pkg => `Reagendado: ${pkg.label} · ${pkg.rescheduledFor} · ${formatAddress(effectiveAddress(pkg.stop))}`),
      ...failed.map((p) => `✖ ${p.label} — ${formatAddress(effectiveAddress(p.stop), false)} — ${p.failReason ?? ''}`),
      ...pending.map((p) => `• ${p.label} — ${formatAddress(effectiveAddress(p.stop), false)} (pendente)`),
    ];
    try { await navigator.clipboard.writeText(lines.join('\n')); setCopied('Resumo copiado.'); } catch { setCopied('O navegador bloqueou a cópia.'); }
  };

  return (
    <div className="screen">
      <h2>Resumo da rota</h2><section className="box stack">{dayReport(s).map(line=><div key={line}>{line}</div>)}</section>
      <ShareOrder s={s}/>
      {(() => { const t = shiftTimes(session!); const closedNoDelivery = pk.filter(p => p.shopeeClosed && p.status !== 'delivered').length; return <div className="box small">
        <div>Organização do carro: <b>{t.organizacao ?? '—'}</b> · Saída: <b>{t.saida ?? '—'}</b> · Meta: <b>{t.meta ?? '—'}</b></div>
        <div>Período de entregas: <b>{t.entregas ?? '—'}</b>{t.ultima ? ` (última às ${t.ultima})` : ''} · Retorno para casa: <b>{t.retorno ?? '—'}</b></div>
        <div>Baixa na Shopee sem entrega física: <b>{closedNoDelivery}</b></div>
      </div>; })()}
      <div className="stats">
        <div><big>{delivered.length}</big>entregues fisicamente</div>
        <div><big>{closed.length}</big>com baixa informada</div>
        <div><big>{failed.length}</big>não entregues</div>
        <div><big>{pending.length}</big>pendentes</div>
        <div><big>{scheduled.length}</big>reagendados</div>
        <div><big>{pk.length}</big>total</div>
      </div>
      {outstanding.map(pkg => <div key={pkg.id} className="warn">Baixa sem entrega física · {pkg.label} · {formatAddress(effectiveAddress(pkg.stop), false)}</div>)}
      {scheduled.length ? <h3>Voltar outro dia ({scheduled.length} pacotes)</h3> : null}
      {scheduled.map(p => <div className="box" key={p.id}><b>{p.label}{p.extra && p.tracking ? ` …${p.tracking.slice(-5)}` : ''}</b> · {p.rescheduledFor ? new Date(p.rescheduledFor + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }) : 'sem data'} · {formatAddress(effectiveAddress(p.stop))}{(() => { const b = physicalBag(session!, p.stop.id, p.id); return b ? ` · Sacola ${b.index} ${colorOf(b.colorKey).name}` : ''; })()}{p.shopeeClosed ? ' · baixa na Shopee feita' : ''}
        <div className="row" style={{ gap: 6, marginTop: 4 }}>
          <button className="btn small" onClick={() => useStore.getState().setClosed(p.stop.id, p.id, !p.shopeeClosed)}>{p.shopeeClosed ? 'Desmarcar baixa' : 'Marcar baixa na Shopee'}</button>
          <button className="btn small" onClick={() => useStore.getState().setPackagesStatus(p.stop.id,'pending',{packageIds:[p.id]})}>Reabrir pacote</button>
        </div>
      </div>)}
      {failed.length ? (
        <div className="stack">
          <h3>Não entregues ({failed.length})</h3>
          <button className="btn primary" onClick={() => { const st = useStore.getState(); for (const p of failed) { st.setPackagesStatus(p.stop.id, 'rescheduled', { packageIds: [p.id], date: nextBusinessDay(), reason: `Volto outro dia — ${p.failReason ?? 'não entregue'}` }); st.setClosed(p.stop.id, p.id, true); } setCopied(`${failed.length} pacotes foram para “Voltar outro dia” com baixa na Shopee.`); }}>Mandar todos para {nextBusinessDayLabel()} · já dei baixa na Shopee</button>
          {failed.map((p) => <div key={p.id} className="err small">{p.label}{p.extra && p.tracking ? ` …${p.tracking.slice(-5)}` : ''} — {formatAddress(effectiveAddress(p.stop), false)} — {p.failReason}
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <button className="btn small" onClick={() => { const st = useStore.getState(); st.setPackagesStatus(p.stop.id, 'rescheduled', { packageIds: [p.id], date: nextBusinessDay(), reason: `Volto outro dia — ${p.failReason ?? 'não entregue'}` }); st.setClosed(p.stop.id, p.id, true); }}>Volto {nextBusinessDayLabel()} · baixa feita</button>
              <button className="btn small" onClick={() => useStore.getState().setPackagesStatus(p.stop.id, 'pending', { packageIds: [p.id] })}>Reabrir</button>
            </div></div>)}
        </div>
      ) : null}
      {pending.length && pending.length < pk.length ? (
        <div className="stack">
          <h3>Pendentes</h3>
          {pending.map((p) => <div key={p.id} className="warn small">{p.label} — {formatAddress(effectiveAddress(p.stop), false)}</div>)}
        </div>
      ) : null}
      <div className="stack">
        <h3>Registro de auditoria</h3>
        {s.audit.length ? [...s.audit].reverse().map((a, i) => (
          <div key={i} className="box small">
            <b>{KIND[a.kind]}</b> · {new Date(a.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}<br />
            {s.stops[a.stopId] ? formatAddress(effectiveAddress(s.stops[a.stopId]), false) : ''} — {a.justification}
            {a.pendingStopIds.length ? <div className="muted">Pendências: {a.pendingStopIds.map((id) => s.stops[id]?.packages.map((p) => p.label).join(' ')).join(' · ')}</div> : null}
          </div>
        )) : <div className="muted">Nenhum registro ainda.</div>}
      </div>
      <div className="stack">
        <h3>Importação</h3>
        <div className="muted small">{s.fileName}</div>
        {s.issues.filter((i) => i.level !== 'info').map((i, k) => <div key={k} className={i.level === 'erro' ? 'err small' : 'warn small'}>{i.message}</div>)}
      </div>
      <div className="row wrap">
        <button className="btn" onClick={copySummary}>Copiar resumo</button>
        <button className="btn" onClick={copy}>Copiar dados (JSON)</button>
        <span className="muted small">Versão do app: {__BUILD__}</span>
      </div>
      <div className="box stack">
        <b>Cópia de segurança</b>
        <span className="muted small">Guarde o arquivo em Arquivos (iPhone) e restaure se trocar de aparelho ou se algo der errado. A ShoSho também mantém uma cópia automática da última gravação.</span>
        <button className="btn" onClick={async () => {
          const text = backupText('rotas-shopee-v1');
          const name = `ShoSho-copia-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
          const file = new File([text], name, { type: 'application/json' });
          try {
            if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Cópia ShoSho' }); setCopied('Cópia enviada.'); return; }
          } catch { /* cancelado */ }
          const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
          setCopied('Cópia de segurança salva: ' + name);
        }}>Salvar cópia de segurança</button>
        <label className="btn">Restaurar de um arquivo<input type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={async e => {
          const f = e.target.files?.[0]; if (!f) return;
          try { const text = await f.text(); if (window.confirm('Substituir a rota atual por esta cópia?')) { useStore.getState().restoreBackup(text); setCopied('Cópia restaurada.'); } }
          catch (err) { setCopied((err as Error).message); }
        }} /></label>
        <button className="btn" onClick={() => {
          const t = autoBackupText(); if (!t) return setCopied('Ainda não há cópia automática.');
          try { if (window.confirm('Voltar para a última gravação automática?')) { useStore.getState().restoreBackup(t); setCopied('Cópia automática restaurada.'); } }
          catch (err) { setCopied((err as Error).message); }
        }}>Restaurar cópia automática</button>
        <button className="btn danger" onClick={() => setConfirm(true)}>Encerrar rota</button>
      </div>
      {copied ? <div className="info">{copied}</div> : null}
      <Modal open={confirm} title="Encerrar rota?" onClose={() => setConfirm(false)}>
        <p>O progresso desta rota será apagado deste aparelho. As localizações conferidas continuam salvas para as próximas rotas.</p>
        <div className="row"><button className="btn danger" onClick={() => { clearSession(); setConfirm(false); }}>Encerrar</button><button className="btn" onClick={() => setConfirm(false)}>Cancelar</button></div>
      </Modal>
    </div>
  );
}
