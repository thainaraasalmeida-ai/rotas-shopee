import { useEffect, useState } from 'react';
import { effectiveAddress } from '../../domain/address';
import { cargoPosition } from '../../optimize/loading';
import { physicalBag, useStore, type Session } from '../../store/store';

export function FastLoad({s}:{s:Session}) {
  const [q,setQ]=useState('');
  const [now,tick]=useState(Date.now);
  const start=s.shift?.sortStartedAt;
  const end=s.shift?.loadedAt;
  useEffect(()=>{
    if(!start||end)return;
    const timer=setInterval(()=>tick(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[start,end]);
  const all=Object.values(s.stops).flatMap(st=>st.packages.filter(p=>p.status==='pending').map(p=>({p,st})));
  const left=all.filter(({p})=>!s.sorted?.[p.id]).length;
  const matches=all.filter(({p})=>q && ((p.number!==null && String(p.number)===q) || (q.length>=5 && (p.tracking||p.trackingSuffix)?.endsWith(q))));
  const mins=start?Math.max(0,((end??now)-start)/60000):0;
  return <section className="box stack">
    <b>Separação rápida · faltam conferir {left} de {all.length}</b>
    <progress style={{width:'100%'}} max={all.length||1} value={all.length-left}/>
    <small>Meta de 20 a 30 min · {start?Math.floor(mins)+' min':'começa ao guardar o primeiro volume'}
    {start&&!end&&left>0&&mins<30?' · '+Math.ceil(left/(30-mins))+' por minuto para fechar em 30 min':''}</small>
    <input aria-label="Número do pacote ou final do rastreio" inputMode="numeric" placeholder="Nº do pacote ou 5 dígitos finais" value={q}
      onChange={e=>setQ(e.target.value.replace(/\D/g,''))}/>
    {q&&!matches.length?<small>Nenhuma correspondência. Confira em Ler etiqueta.</small>:null}
    {matches.length>1?<b>Mais de uma opção. Confira o endereço e o rastreio.</b>:null}
    {matches.map(({st,p})=>{
      const b=physicalBag(s,st.id,p.id);
      const a=effectiveAddress(st);
      if(!b)return <small key={p.id}>Recalcule a rota antes de separar.</small>;
      const extra=st.packages.filter(x=>x.extra&&x.status==='pending').length;
      return <div className="stack" key={p.id}>
        <strong style={{fontSize:22}}>Sacola {b.index} · {cargoPosition(b.index,!!s.specials?.[st.id])}</strong>
        <span>{p.label} {p.tracking?'…'+p.tracking.slice(-5):''} · {a.street}, {a.number} {p.complement}</span>
        {extra>0?<small>{extra} adicional(is) nesta parada. Confira cada um em Ler etiqueta.</small>:null}
        {s.sorted?.[p.id]?<b>Já guardado</b>:<button className="btn primary" onClick={()=>{
          useStore.getState().recordSort(p.id,b.index,b.colorKey);setQ('');
        }}>Guardei só este volume</button>}
      </div>;
    })}
  </section>;
}
