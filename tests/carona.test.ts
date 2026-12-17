import { expect, it } from 'vitest';
import { parseSheetRows } from '../src/importers/spreadsheet';
import { buildSnapshot, decryptSnapshot, encryptSnapshot, parseShareHash } from '../src/services/carona';
import { useStore } from '../src/store/store';

const header = ['Sequence', 'SPX TN', 'Destination Address', 'City'];

it('link da carona carrega topico e chave no fragmento', () => {
  expect(parseShareHash('#carona=shosho-abc123.Chave-456_xyz')).toEqual({ topic: 'shosho-abc123', key: 'Chave-456_xyz' });
  expect(parseShareHash('#entregar')).toBeNull();
});

it('resumo da carona vai cifrado e volta igual, sem rastreio dos pacotes', async () => {
  const result = parseSheetRows([header,
    ['1', 'BR0001', 'Rua A, 10', 'Ipatinga'],
    ['2', 'BR0002', 'Rua B, 20', 'Ipatinga'],
  ], 'exemplo');
  useStore.getState().loadImport(result);
  const snap = buildSnapshot(useStore.getState().session!);
  expect(snap.current?.street).toContain('Rua A');
  expect(snap.current?.waze).toContain('waze.com');
  expect(snap.next[0]?.street).toContain('Rua B');
  expect(JSON.stringify(snap)).not.toContain('BR0001');

  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const cipher = await encryptSnapshot(snap, key);
  expect(cipher).not.toContain('Rua');
  const back = await decryptSnapshot(cipher, key);
  expect(back.current?.street).toBe(snap.current?.street);
  await expect(decryptSnapshot(cipher, Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'))).rejects.toThrow();
});

it('otimizar a ordem nao renumera a sacola montada pela sequencia', async () => {
  const { physicalBag } = await import('../src/store/store');
  const rows = [header, ...Array.from({ length: 20 }, (_, i) => [String(i + 1), 'BR' + (1000 + i), `Rua Exemplo ${i + 1}, ${10 + i}`, 'Ipatinga'])];
  useStore.getState().loadImport(parseSheetRows(rows, 'exemplo'));
  const s = useStore.getState().session!;
  const target = s.importedOrder[15];
  const before = physicalBag(s, target)?.index;
  // Simula a otimizacao: a parada do meio vira a primeira e os grupos sao recortados pela nova ordem.
  const order = [target, ...s.importedOrder.filter((id) => id !== target)];
  let at = 0;
  const groups = s.plan.groups.map((g) => {
    const stopIds = order.slice(at, at + g.stopIds.length);
    at += g.stopIds.length;
    return { ...g, stopIds };
  });
  const optimized = { ...s, plan: { ...s.plan, order, groups } };
  expect(physicalBag(optimized, target)?.index).toBe(before);
  expect(before).toBeGreaterThan(1);
});

it('voltar para a montagem restaura ordem e sacolas da sequencia', () => {
  const rows = [header, ...Array.from({ length: 20 }, (_, i) => [String(i + 1), 'BR' + (2000 + i), `Rua Montagem ${i + 1}, ${10 + i}`, 'Ipatinga'])];
  useStore.getState().loadImport(parseSheetRows(rows, 'exemplo'));
  const s0 = useStore.getState().session!;
  useStore.setState({ session: { ...s0, montagemOrder: false, plan: { ...s0.plan, order: [...s0.importedOrder].reverse() } } });
  useStore.getState().followMontagem();
  const s = useStore.getState().session!;
  expect(s.plan.order).toEqual(s.importedOrder);
  expect(s.montagemOrder).toBe(true);
});

it('pacotes do comeco da sequencia ficam na sacola 1', async () => {
  const { physicalBag } = await import('../src/store/store');
  const rows = [header, ...Array.from({ length: 126 }, (_, i) => [String(i + 1), 'BR' + (3000 + i), `Rua Sequencia ${i + 1}, ${10 + i}`, 'Ipatinga'])];
  useStore.getState().loadImport(parseSheetRows(rows, 'exemplo'));
  const s = useStore.getState().session!;
  expect(physicalBag(s, s.importedOrder[0])?.index).toBe(1);
  expect(physicalBag(s, s.importedOrder[3])?.index).toBe(1);
  expect(physicalBag(s, s.importedOrder[58])?.index).toBeGreaterThan(1);
});
