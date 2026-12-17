import { expect,it } from 'vitest';
import { refineAreas } from '../src/optimize/sequence';
import { around, dayReport } from '../src/audit/day';
import type { Session } from '../src/store/store';
import type { Stop } from '../src/domain/types';
import { auditLeaving } from '../src/audit/audit';

const road={street:['A','B','C','D'],durations:[[0,110,30,400],[200,0,120,15],[30,110,0,300],[300,15,180,0]],fromStart:[0,300,250,400]};
it('fecha dois trechos sem retornar e considera o sentido',()=>{
 const r=refineAreas([0,1,2,3],road,['x','x','x','x'],new Set([0,3]));
 expect(r.order).toEqual([0,2,1,3]);expect(r.after).toBe(0);expect(r.delta).toBeLessThan(0);
});
it('preserva posições fixas',()=>{
 expect(refineAreas([0,1,2,3],road,['x','x','x','x'],new Set([0,1,2,3])).order).toEqual([0,1,2,3]);
});
it('não cria grupos juntando lados opostos',()=>{
 expect(refineAreas([0,1,2,3],{...road,side:[1,1,-1,-1]},['x','x','x','x'],new Set()).before).toBe(0);
});
function stop(id:string,street:string,lat:number):Stop{
 return {id,original:{street,number:id,raw:street},geo:{lat,lng:-42,precision:'numero',verified:false,source:'teste'},dividerSide:1,packages:[{id,label:id,extra:false,number:+id,status:'pending'}],flags:[],propertyType:'desconhecido',propertyTypeSource:'nenhum',complement:'',notes:''};
}
it('mostra a rua inteira, excluindo travessias e localização vaga da caminhada',()=>{
 const a=stop('1','Rua A',-19),b=stop('2','Rua A',-19.0004),c=stop('3','Rua A',-19.0005),d=stop('4','Rua A',-19.0006);
 c.dividerSide=-1;d.geo!.precision='rua';
 const list=around(a,[a,b,c,d]);expect(list).toHaveLength(3);expect(list.filter(x=>x.walk).map(x=>x.stop.id)).toEqual(['2']);
});
it('inclui adicional e todas as pendências mesmo após quatro paradas',()=>{
 const a=stop('1','Rua A',-19);a.packages[0].status='delivered';
 const list=Array.from({length:7},(_,i)=>stop(String(i+2),'Rua A',-19));
 list[6].packages[0].extra=true;
 const alert=auditLeaving(a,stop('9','Rua B',-19),list)[0];
 expect(alert.stopIds).toHaveLength(7);expect(alert.message).toContain('+1');
});
it('relatório conta retorno, tempo e baixa sem entrega',()=>{
 const stops=[stop('1','Rua A',-19),stop('2','Rua B',-19),stop('3','Rua A',-19)];
 stops.forEach((s,i)=>Object.assign(s.packages[0],{updatedAt:2000000+i*60000,status:i===1?'failed':'delivered',shopeeClosed:true}));
 const report=dayReport({stops:Object.fromEntries(stops.map(s=>[s.id,s])),audit:[],shift:{sortStartedAt:1000,loadedAt:1501000,departedAt:1600000}} as unknown as Session).join(' ');
 for(const text of ['1 retorno','25 min','2/3','1 baixa'])expect(report).toContain(text);
});
it('130 paradas mantêm todas as identidades e respeitam o teto de tempo',()=>{
 const ids=Array.from({length:130},(_,i)=>i);
 const result=refineAreas(ids,{durations:ids.map(i=>ids.map(j=>Math.abs(i-j)*35+(i>j?25:0))),street:ids.map(i=>String(Math.floor(i/5)))},ids.map(()=>''),new Set());
 expect(result.order.slice().sort((a,b)=>a-b)).toEqual(ids);expect(result.delta).toBeLessThanOrEqual(90);
});
