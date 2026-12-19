import { expect,it } from 'vitest';
import { shareOrder } from '../src/ui/components/ShareOrder';
import { parseSheetRows } from '../src/importers/spreadsheet';
import type { Session } from '../src/store/store';
it('compartilha a sequência atual com a sacola física e os adicionais restantes',()=>{
 const r=parseSheetRows([['Sequence','Destination Address'],['37+3','Rua Alfa, 10'],['38','Rua Beta, 20'],['39','Rua Gama, 30']],'t.xlsx');
 const [a,b,c]=r.stops;
 a.packages[1].status='delivered';
 const s={stops:Object.fromEntries(r.stops.map(st=>[st.id,st])),skipped:[],cursor:c.id,plan:{order:[a.id,b.id,c.id],groups:[]},carLoad:r.stops.map((x,i)=>({index:i+1,stopIds:[x.id]}))} as unknown as Session;
 const text=shareOrder(s);
 expect(text).toContain('3 paradas · 5 volumes');
 expect(text).toContain('Sacola 1 · frente · 3 volumes\n2ª · #37 +2');
 expect(text.indexOf('Sacola 1')).toBeGreaterThan(text.indexOf('Sacola 3'));
 expect(shareOrder(s,false,false,false)).toContain('1. S3 · #39\n2. S1 · #37 +2\n3. S2 · #38');
 expect(text).not.toContain('Rua Alfa');
 expect(shareOrder(s,true,true)).toContain('Rua Alfa');
 expect(shareOrder(s,true)).toContain('6 volumes');
});
