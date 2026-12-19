import { effectiveAddress, normalizeStreet, streetKey } from '../domain/address';
import type { Stop } from '../domain/types';

// Sentido indicado pela entregadora. Não generalizar a outras avenidas.
export function descentNumber(stop: Stop) {
  const a = effectiveAddress(stop);
  if (streetKey(a) !== 'mg|ipatinga|avenida japao' ||
      (a.district && !normalizeStreet(a.district).startsWith('cariru'))) return 0;
  return Number(a.number.match(/^\s*(\d+)/)?.[1] ?? 0);
}

// Intercala a descida com as demais ruas mantendo a ordem relativa destas.
// Compara o tempo de carro em cada direção e evita sair e voltar à avenida.
export function descentOrder(order: number[], numbers: number[], times: number[][], start?: number[]): number[] {
  const avenue = order.filter(i => numbers[i]);
  if (!avenue.some((a,k) => k && numbers[a] > numbers[avenue[k-1]])) return order;
  avenue.sort((a,b) => numbers[b] - numbers[a]);
  const other = order.filter(i => !numbers[i]);
  if (!other.length) return avenue;
  const lists = [avenue, other];
  const cols = other.length + 1;
  const size = (avenue.length + 1) * cols * 2;
  const costs = new Float64Array(size).fill(Infinity);
  const prev = new Uint8Array(size);
  const key = (a:number,b:number,k:number) => 2*(a*cols+b)+k;
  for (let a=0; a<=avenue.length; a++) for (let b=0; b<=other.length; b++) {
    const counts = [a,b];
    for (const k of [0,1]) {
      if (!counts[k]) continue;
      const end = lists[k][counts[k]-1];
      const dest = key(a,b,k);
      if (a+b === 1) { costs[dest] = start?.[end] ?? 0; continue; }
      const x = a - (k===0 ? 1 : 0), y = b - (k===1 ? 1 : 0);
      for (const j of [0,1]) {
        const n = j===0 ? x : y;
        if (!n) continue;
        const before = lists[j][n-1];
        const cost = costs[key(x,y,j)] + times[before][end] + (j!==k ? 45 : 0);
        if (cost < costs[dest]) { costs[dest]=cost; prev[dest]=j; }
      }
    }
  }
  let a=avenue.length, b=other.length;
  let k = costs[key(a,b,0)] < costs[key(a,b,1)] ? 0 : 1;
  const result:number[]=[];
  while (a+b) {
    const previous = prev[key(a,b,k)];
    result.push(k===0 ? avenue[--a] : other[--b]);
    k=previous;
  }
  return result.reverse();
}
