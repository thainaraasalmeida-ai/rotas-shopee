import { useEffect, useRef, useState } from 'react';
import { colorOf } from '../../domain/colors';
import { effectiveAddress } from '../../domain/address';
import type { Stop } from '../../domain/types';
import { sameStretch, fmtDrive, MAX_ACCURACY_M } from '../../services/nearby';
import { optimizeRoute } from '../../services/pipeline';
import { haversineMeters } from '../../services/routing/haversine';
import type { Session } from '../../store/store';
import { isPending, physicalBag, currentStopId, useStore } from '../../store/store';
import '../shosho/shosho.css';

const streetLine = (st: Stop) => { const a = effectiveAddress(st); return `${a.street}${a.number ? ', ' + a.number : ''}`; };
const pendingLabels = (st: Stop) => st.packages.filter(p => p.status === 'pending').map(p => p.label);

function Bag({ stopId }: { stopId: string }) {
  const s = useStore(x => x.session)!;
  const b = physicalBag(s, stopId);
  if (!b) return <span className="ss-bag">Sem sacola</span>;
  const c = colorOf(b.colorKey);
  return <span className="ss-bag"><span className="ss-sw" style={{ ['--bc' as string]: c.bg }} />Sacola {b.index} · {c.name}</span>;
}


type Row={id:string;seconds:number;meters?:number;line:number};
export function NearbyScreen({onGo}:{onGo:()=>void}){
  const session=useStore(x=>x.session)!;
  const [busy,setBusy]=useState('');
  const [warn,setWarn]=useState('');
  const [result,setResult]=useState<{rows:Row[];accuracy:number;base:Session;after:Session}|null>(null);
  const abort=useRef<AbortController|null>(null);
  useEffect(()=>()=>abort.current?.abort(),[]);
  const current=currentStopId(session);
  const planned=current && session.stops[current];
  const pending=Object.values(session.stops).filter(isPending);
  const valid=result?.after===session?result:null;
  async function search(first?:string){
    abort.current?.abort();
    const ac=new AbortController();abort.current=ac;
    const base=session;
    setWarn('');setBusy('Localizando pelo GPS…');
    try {
      if(!navigator.geolocation)throw new Error('Ative a localização neste aparelho.');
      const p=await new Promise<GeolocationPosition>((ok,fail)=>navigator.geolocation.getCurrentPosition(ok,
        e=>fail(new Error(e.code===1?'Permita o acesso à localização.':'GPS indisponível. Tente novamente.')),
        {enableHighAccuracy:true,timeout:15000,maximumAge:0}));
      ac.signal.throwIfAborted();
      const accuracy=Math.ceil(p.coords.accuracy);
      if(!Number.isFinite(accuracy)||accuracy>MAX_ACCURACY_M)throw new Error('GPS impreciso. Tente de novo em local aberto.');
      const here={lat:p.coords.latitude,lng:p.coords.longitude};
      const rows:Row[]=[];
      const check=()=>{if(useStore.getState().session!==base)throw new Error('As entregas mudaram. Busque novamente.');};
      check();
      const {plan}=await optimizeRoute(x=>setBusy(x.step),ac.signal,here,first,false,(stops,times,distances)=>{
        stops.forEach((st,i)=>rows.push({id:st.id,seconds:times[i],meters:distances?.[i],line:haversineMeters(here,st.geo!)}));
      });
      ac.signal.throwIfAborted();check();
      rows.sort((a,b)=>a.seconds-b.seconds||a.line-b.line);
      const next=plan.order.find(id=>isPending(base.stops[id]));
      if(!next)throw new Error('Sem entregas pendentes.');
      useStore.setState({session:{...base,plan,cursor:next,detour:undefined,
        skipped:base.skipped.filter(id=>id!==next),
        audit:[...base.audit,{at:Date.now(),kind:'recalculo',stopId:next,justification:'Perto de mim · GPS ±'+accuracy+' m',pendingStopIds:[]}]}});
      setResult({rows,accuracy,base,after:useStore.getState().session!});
    }catch(e){
      if(!ac.signal.aborted)setWarn((e as Error).message+' Nenhuma alteração foi aplicada nesta busca.');
    }finally{if(!ac.signal.aborted)setBusy('');}
  }
  function undo(){
    if(!valid||useStore.getState().session!==valid.after)return;
    useStore.setState({session:{...valid.base,audit:[...session.audit,{at:Date.now(),kind:'recalculo',stopId:current||'',justification:'Sequência anterior restaurada',pendingStopIds:[]}]}});
    setResult(null);setWarn('Sequência anterior restaurada.');
  }
  return <div className="screen ss">
    <h2 className="ss-h">Perto de mim</h2>
    <p className="small">Atualiza todas as pendências a partir do GPS. Mantém as sacolas, as baixas e as paradas fixadas no fim.</p>
    <button className="ss-btn go" disabled={!!busy||!pending.length} onClick={()=>search()}>Buscar e recalcular daqui</button>
    {busy && <div role="status" className="info">{busy}</div>}
    {warn && <div role="alert" className="ss-near-warn">{warn}</div>}
    {!pending.length?<p>Rota concluída.</p>:null}
    {planned&&isPending(planned)&&<section className="ss-near-plan">
      <span>{valid?'Rota atualizada · '+valid.rows.length+' paradas · GPS ±'+valid.accuracy+' m':'Parada atual'}</span>
      <b>{streetLine(planned)}</b>
      <span>{pendingLabels(planned).join(' ')} · <Bag stopId={planned.id}/></span>
      <button className="ss-btn go" disabled={!!busy} onClick={onGo}>Ir para entrega</button>
      {valid&&<button className="ss-btn ghost" disabled={!!busy} onClick={undo}>Desfazer recálculo</button>}
    </section>}
    {valid&&<>
      <details><summary>Ver nova sequência de entrega</summary>
        <ol>{session.plan.order.filter(id=>isPending(session.stops[id])).map(id=><li key={id}>{streetLine(session.stops[id])} · <Bag stopId={id}/></li>)}</ol>
      </details>
      <h3>Mais próximas de carro</h3>
      <p className="small">Por tempo desde a última busca. A sequência considera o trajeto inteiro.</p>
      <ol className="ss-near">{valid.rows.map((row,i)=>{
        const st=session.stops[row.id], same=sameStretch(session,row.id);
        return <li className="ss-near-card" key={row.id}>
          <div className="ss-near-top"><span className="ss-nnum">{i+1}</span><b>{fmtDrive(row.seconds)}</b>
          <span>{row.meters?Math.round(row.meters)+' m pelas ruas':Math.round(row.line)+' m em linha reta'}</span></div>
          <div className="ss-near-street">{streetLine(st)}</div>
          <div>{effectiveAddress(st).district} · <Bag stopId={st.id}/></div>
          <div className="ss-near-pk">{pendingLabels(st).map((label,j)=><span key={j}>{label}</span>)}</div>
          {!!row.meters&&row.meters>2.5*row.line+250&&<div className="ss-near-flag warn">O caminho de carro exige uma volta.</div>}
          {!!same.length&&<div className="ss-near-flag same">Nesta rua, até 300 m em linha reta: {same.map(id=>'nº '+effectiveAddress(session.stops[id]).number+' · sacola '+(physicalBag(session,id)?.index??'?')).join(', ')}</div>}
          {row.id===current?<b>Próxima entrega</b>:session.pinnedLast?.includes(row.id)?<b>Fixada para o fim</b>:
            <button className="ss-btn ghost" disabled={!!busy} onClick={()=>search(row.id)}>Começar aqui e recalcular</button>}
        </li>;
      })}</ol>
    </>}
  </div>;
}
