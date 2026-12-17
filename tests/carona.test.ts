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
