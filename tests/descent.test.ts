import { it,expect } from 'vitest';
import { parseSheetRows } from '../src/importers/spreadsheet';
import { optimizedPlan } from '../src/optimize/plan';
import { descentNumber, descentOrder } from '../src/optimize/descent';

it('separa a volta a pé e retoma o cálculo de carro na base',()=>{
  const stops=parseSheetRows([
    ['Sequence','Destination Address','City','Bairro'],
    ['1+10','Av. Japão, 500','Ipatinga','Cariru'],
    ['2','Av. Japão, 510','Ipatinga','Cariru'],
    ['3','Avenida Japao, 530','Ipatinga','Cariru'],
    ['4','Av. Japão, 300','Ipatinga','Cariru'],
    ['5','Av. Japão, 450','Ipatinga','Cariru'],
    ['6','Av. Japão, 650','Outra cidade','Cariru'],
  ],'exemplo.xlsx').stops;
  stops.forEach((s,i)=>{s.geo={lat:-20,lng:-43+[0,.0001,.0003,.003,.002,.005][i],precision:'shopee',verified:false,source:'teste'};});
  expect(stops.map(descentNumber)).toEqual([500,510,530,300,450,0]);
  const durations=stops.map((_,i)=>stops.map((_,j)=>i===j?0:10));
  durations[0][2]=450;
  const plan=optimizedPlan(stops,stops,{method:'malha-viaria',durations,provider:'teste'},
    {groupCount:2,bulkStart:stops[0].id,exclude:[stops[0].id]});
  const ids=stops.map(s=>s.id);
  expect(plan.walkLoop).toEqual({base:ids[0],ids:[ids[2],ids[1]]});
  expect(plan.order.slice(0,3)).toEqual([ids[0],ids[2],ids[1]]);
  expect(plan.order.indexOf(ids[4])).toBeLessThan(plan.order.indexOf(ids[3]));
  expect(plan.totalSeconds).toBe(30);
  expect(plan.legSeconds?.[ids[2]]).toBe(0);
});
it('mantém as demais ruas na ordem relativa e só desce a avenida',()=>{
  const times=Array.from({length:5},()=>[0,30,20,40,10]);
  const numbers=[210,0,400,350,0];
  const order=descentOrder([0,1,2,3,4],numbers,times);
  expect(order.filter(i=>numbers[i])).toEqual([2,3,0]);
  expect(order.filter(i=>!numbers[i])).toEqual([1,4]);
});
