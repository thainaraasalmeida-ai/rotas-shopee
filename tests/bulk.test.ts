import { expect, it, vi } from 'vitest';
import { parseSheetRows } from '../src/importers/spreadsheet';
import { bulkStart, pendingVisits, physicalBag, useStore } from '../src/store/store';
import { optimizeRoute } from '../src/services/pipeline';
import { carLoading } from '../src/optimize/loading';
import { shareOrder } from '../src/ui/components/ShareOrder';

it('começa pelo maior ponto, visita vizinhos acessíveis e só então corta as sacolas', async () => {
  const data = parseSheetRows([['Sequence','Destination Address'],
    ['1','Rua Longe, 1'], ['2','Rua Volta, 2'], ['3+9','Rua Fora, 3'],
    ['4','Rua Perto, 4'], ['5+24','Rua Alfa, 50'], ['6','Rua Alfa, 52'],
    ['7','Rua Dividida, 7']], 'teste.xlsx');
  const stops = data.stops;
  stops.forEach((st,i) => {
    st.geo = {lat: -20, lng: -43 + [0.01,0.0003,0.02,0.001,0,0.0001,0.0004][i],
      precision:'shopee',verified:false,source:'teste'};
    st.dividerSide = i === 6 ? -1 : 1;
  });
  useStore.getState().loadImport(data);
  const s = useStore.getState().session!;
  const ids = s.importedOrder;
  expect(bulkStart(s)?.id).toBe(ids[4]);
  expect(bulkStart({...s,pinnedLast:[ids[4]]})?.id).toBe(ids[2]);
  const durations = stops.map((_,i)=>stops.map((_,j)=>i===j?0:30));
  durations[4][1] = 210; // retorno demorado, sentido inverso curto
  vi.stubGlobal('fetch',async()=>({ok:true,json:async()=>({code:'Ok',durations})}));
  try { await optimizeRoute(()=>{}); } finally { vi.unstubAllGlobals(); }
  const built = useStore.getState().session!;
  expect(pendingVisits(built).slice(0,3)).toEqual([ids[4],ids[5],ids[3]]);
  expect(physicalBag(built,ids[5])?.index).toBe(2);
  expect(shareOrder(built)).toMatch(/Sacola 1 especial .*25 volumes\n1ª · #5 \+24/);
  expect(built.plan.groups[0].stopIds).toEqual([ids[4]]);
  expect(built.plan.groups.flatMap(g=>g.stopIds)).toEqual(built.plan.order);
  expect(built.plan.groups.map(g=>g.index)).toEqual(built.plan.groups.map((_,i)=>i+1));
  const bags = carLoading(built);
  useStore.getState().saveCarLoad(bags.map(b=>b.group));
  const loaded = useStore.getState().session!;
  useStore.getState().setPlan({...loaded.plan,order:[...loaded.plan.order].reverse()});
  expect(useStore.getState().session!.plan.groups).toBe(loaded.plan.groups);
  expect(bulkStart(loaded)).toBeUndefined();
  expect(pendingVisits(loaded)[0]).toBe(ids[4]);
  expect(physicalBag(loaded,ids[5])?.index).toBe(2);
});
