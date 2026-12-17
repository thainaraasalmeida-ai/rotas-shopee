import type { Session } from '../store/store';
import type { Stop } from '../domain/types';
import { streetKey, effectiveAddress } from '../domain/address';
import { haversineMeters } from '../services/routing/haversine';

export function around(current:Stop, all:Stop[]) {
  const usable=(s:Stop)=>s.geo && (s.geo.verified || ['numero','shopee','gps'].includes(s.geo.precision));
  const key=streetKey(effectiveAddress(current));
  return all.filter(s=>s.id!==current.id && s.packages.some(p=>p.status==='pending'))
    .map(stop=>{
      const same=streetKey(effectiveAddress(stop))===key;
      const across=!!current.dividerSide && !!stop.dividerSide && current.dividerSide!==stop.dividerSide;
      const meters=usable(stop)&&usable(current)?Math.round(haversineMeters(current.geo!,stop.geo!)):Infinity;
      const walk=!across && meters>0 && meters<=100 && stop.packages.filter(p=>p.status==='pending').length<=3;
      return {stop,same,across,meters,walk};
    }).filter(x=>x.same||x.walk).sort((a,b)=>Number(b.walk)-Number(a.walk)||Number(a.across)-Number(b.across)||a.meters-b.meters);
}

export function dayReport(s:Session) {
  const packages=Object.values(s.stops).flatMap(st=>st.packages);
  const done=packages.filter(p=>p.status==='delivered').length;
  const gaps=packages.filter(p=>p.shopeeClosed && p.status!=='delivered').length;
  const failures=packages.filter(p=>p.status==='failed').length;
  const later=packages.filter(p=>p.status==='rescheduled').length;
  const events=Object.values(s.stops).flatMap(st=>st.packages.filter(p=>p.status!=='pending' && p.updatedAt)
    .map(p=>({at:p.updatedAt!,a:effectiveAddress(st)}))).sort((a,b)=>a.at-b.at);
  let prev='', repeats=0;
  const seen=new Set<string>(), names=new Set<string>();
  for(const {a} of events){
    const key=streetKey(a);
    if(prev!==key && seen.has(key)){repeats++;names.add(a.street);}
    seen.add(key);prev=key;
  }
  const exits=s.audit.filter(x=>['saiu-com-pendencia','atravessou-com-pendencia'].includes(x.kind)).length;
  const lines=[`${done}/${packages.length} entregues · ${failures} ocorrências · ${later} reagendados · ${packages.length-done-failures-later} pendentes`];
  const shift=s.shift;
  if(shift?.sortStartedAt && shift.loadedAt && shift.loadedAt>=shift.sortStartedAt){
    const m=Math.round((shift.loadedAt-shift.sortStartedAt)/60000);
    lines.push(`Carga: ${m} min · ${m<=30?'dentro da meta de 30 min':'acima da meta. Revise os volumes sem número antes da próxima carga.'}`);
  }
  const elapsed=(events.at(-1)?.at??0)-(shift?.departedAt??0);
  if(shift?.departedAt && elapsed>=60000) lines.push(`Saída até o último registro: ${Math.round(elapsed/60000)} min · ${(done*3600000/elapsed).toFixed(1)} entregues/h`);
  if(events.length) lines.push(`${repeats} retorno(s) pela ordem dos registros, sem GPS${repeats?' · '+[...names].join(', '):''}`);
  lines.push(`${exits} saída(s) com pendência registrada. ${exits||repeats?'Revise a sequência e as justificativas.':'Nenhuma saída com ressalva registrada.'}`);
  if(gaps) lines.unshift(`Atenção: ${gaps} baixa(s) sem entrega física. Confira no relatório.`);
  return lines;
}
