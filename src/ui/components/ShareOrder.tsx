import { useState } from 'react';
import { effectiveAddress } from '../../domain/address';
import { canPrepareBags, inProgress, pendingVisits, physicalBag, type Session } from '../../store/store';

export function shareOrder(s:Session, full=false, addresses=false, byBag=true) {
  const ids=full?s.plan.order:pendingVisits(s);
  const aliases=new Map(Object.entries(s.stickerAlias??{}).map(([code,id])=>[id,code]));
  const bags=new Map<number,{lines:string[];count:number;special:boolean}>();
  let total=0;
  const rows=ids.map((id,i)=>{
    const stop=s.stops[id], a=effectiveAddress(stop);
    const groups=new Map<string,string[]>();
    for(const p of stop.packages){
      if(!full && p.status!=='pending')continue;
      total++;
      const bag=physicalBag(s,id,p.id)?.index;
      const status={pending:'pendente',delivered:'entregue',failed:'não entregue',rescheduled:'reagendado'}[p.status];
      const key=(bag?'S'+bag:'sem sacola')+(full?' · '+status:'');
      const list=groups.get(key)??[];
      list.push(p.extra?(aliases.has(p.id)?'adicional '+aliases.get(p.id):''):p.number!=null?'#'+p.number:'sem nº');
      groups.set(key,list);
    }
    const suffix=addresses?' — '+[a.street,a.number,a.district].filter(Boolean).join(', '):'';
    const line=[...groups].map(([key,labels])=>{
      const extra=labels.filter(l=>!l).length;
      const marks=[...labels.filter(Boolean),...(extra?['+'+extra]:[])].join(' ');
      const [bag,status]=key.split(' · ');
      const n=Number(bag.slice(1))||0;
      const entry=bags.get(n)??{lines:[],count:0,special:false};
      entry.count+=labels.length;
      entry.special ||= !!s.specials?.[id] || !!s.plan.groups.find(g=>g.index===n)?.special;
      entry.lines.push((i+1)+'ª · '+marks+(status?' · '+status:'')+suffix);
      bags.set(n,entry);
      return key+' · '+marks;
    }).join(' / ');
    return (i+1)+'. '+line+(addresses?' — '+[a.street,a.number,a.district].filter(Boolean).join(', '):'');
  });
  if(byBag){
    const blocks=[...bags].map(([n,b])=>{
      const place=b.special||n>=7?'porta-malas':n>=3?'banco de trás':'frente';
      return [(n?'Sacola '+n+(b.special?' especial':'')+' · '+place:'Conferir sacola')+' · '+b.count+(b.count===1?' volume':' volumes'),...b.lines].join('\n');
    });
    return ['ShoSho · '+(full?'Plano completo':'Entregas pendentes')+' por sacola',ids.length+' paradas · '+total+' volumes','1ª = posição na rota · # = pacote · + = adicionais','',blocks.join('\n\n')].join('\n');
  }
  return ['ShoSho · '+(full?'Plano completo':'Próximas entregas'),ids.length+' paradas · '+total+' volumes',
    'S = sacola · # = pacote · + = adicionais',...rows].join('\n');
}

export function ShareOrder({s}:{s:Session}){
  const [full,setFull]=useState(false);
  const [addresses,setAddresses]=useState(false);
  const [msg,setMsg]=useState('');
  const [byBag,setByBag]=useState(true);
  if (!canPrepareBags(s) && !inProgress(s)) return null;
  const text=shareOrder(s,full,addresses,byBag);
  const copy=async()=>{
    try{await navigator.clipboard.writeText(text);setMsg('Copiado. Cole na conversa do WhatsApp.');}
    catch{setMsg('Selecione o texto da lista e copie manualmente.');}
  };
  const send=async()=>{
    if(!navigator.share)return copy();
    try{await navigator.share({text});}
    catch(e){if((e as Error).name!=='AbortError')setMsg('Use Copiar e cole a lista no WhatsApp.');}
  };
  return <details className="box" style={{marginBlock:10}}>
    <summary style={{fontWeight:700,cursor:'pointer'}}>Compartilhar ordem de entrega</summary>
    <div className="stack" style={{marginTop:10}}>
      {s.plan.stale&&<b>Rota desatualizada. Recalcule antes de compartilhar.</b>}
      <select aria-label="Organização da lista" value={byBag?'bag':'route'} onChange={e=>{setByBag(e.target.value==='bag');setMsg('');}}>
        <option value="bag">Por sacola, na ordem de entrega</option>
        <option value="route">Sequência corrida da rota</option>
      </select>
      <select aria-label="Quais entregas compartilhar" value={full?'all':'next'} onChange={e=>{setFull(e.target.value==='all');setMsg('');}}>
        <option value="next">Pendentes a partir da próxima parada</option>
        <option value="all">Plano completo com situação dos pacotes</option>
      </select>
      <label><input style={{width:'auto'}} type="checkbox" checked={addresses} onChange={e=>{setAddresses(e.target.checked);setMsg('');}}/> Incluir rua, número e bairro</label>
      <textarea aria-label="Prévia da ordem" rows={7} readOnly value={text} style={{width:'100%',fontSize:16}}/>
      <div className="row wrap"><button className="btn primary" disabled={!!s.plan.stale} onClick={send}>Compartilhar</button>
      <button className="btn" onClick={copy}>Copiar lista</button></div>
      <small role="status">{msg||'Lista atual. Compartilhe de novo se recalcular a rota.'}</small>
    </div>
  </details>;
}
