import { expect, it } from 'vitest';
import { parseSheetRows } from '../src/importers/spreadsheet';
import { optimizedPlan } from '../src/optimize/plan';
import { currentStopId, plannedStopId, useStore } from '../src/store/store';

const header = ['Sequence', 'SPX TN', 'Destination Address', 'City'];

it('começa pela sacola grande fora da ordem e volta para a primeira parada planejada', () => {
  const rows = [header,
    ['1', 'BR0001', 'Rua A, 10', 'Ipatinga'],
    ['2', 'BR0002', 'Rua B, 20', 'Ipatinga'],
    ['3', 'BR0003', 'Rua C, 30', 'Ipatinga'],
    ['4', 'BR0004', 'Rua C, 30', 'Ipatinga'],
    ['5', 'BR0005', 'Rua C, 30', 'Ipatinga'],
  ];
  const result = parseSheetRows(rows, 'exemplo');
  useStore.getState().loadImport(result);
  const s = () => useStore.getState().session!;
  const first = currentStopId(s())!;
  const bigBag = result.stops.find((st) => st.packages.length === 3)!;

  useStore.getState().startDetour(bigBag.id);
  expect(currentStopId(s())).toBe(bigBag.id);
  expect(plannedStopId(s())).toBe(first);

  useStore.getState().setPackagesStatus(bigBag.id, 'delivered');
  useStore.getState().endDetour();
  expect(currentStopId(s())).toBe(first);
  expect(s().audit.some((a) => a.kind === 'desvio' && a.justification.includes('fora da ordem'))).toBe(true);
});

it('uma parada sem localização vai para o fim sem travar as sacolas', () => {
  const rows = [header,
    ['1', 'BR0001', 'Rua A, 10', 'Ipatinga'],
    ['2', 'BR0002', 'Rua B, 20', 'Ipatinga'],
    ['3', 'BR0003', 'Rua C, 30', 'Ipatinga'],
  ];
  const result = parseSheetRows(rows, 'exemplo');
  const located = result.stops.slice(0, 2);
  located.forEach((st, i) => { st.geo = { lat: -19.47 - i * 0.001, lng: -42.54, precision: 'shopee', source: 'teste', verified: false }; });
  const plan = optimizedPlan(result.stops, located, {
    durations: [[0, 60], [60, 0]],
    distances: [[0, 500], [500, 0]],
    method: 'malha-viaria',
    provider: 'teste',
  }, { groupCount: 2, importedOrder: result.stops.map((st) => st.id) });
  expect(plan.bagsByRoute).toBe(true);
  expect(plan.order[plan.order.length - 1]).toBe(result.stops[2].id);
  expect(plan.groups.flatMap((g) => g.stopIds)).toContain(result.stops[2].id);
});
