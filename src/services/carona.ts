import { effectiveAddress } from '../domain/address';
import { colorOf } from '../domain/colors';
import { shortLabel } from '../domain/packages';
import { wazeLink } from '../integrations/waze';
import { currentStopId, isPending, orderedStops, pendingVisits, physicalBag, type Session } from '../store/store';

/**
 * Modo carona: a dona da rota publica um resumo cifrado da parada atual;
 * quem recebe o link só assiste e navega. O servidor de mensagens só vê
 * texto cifrado: a chave vai no fragmento do link (#carona=...), que
 * nunca é enviado ao servidor.
 */
export interface CaronaStop {
  pos: number;
  street: string;
  district: string;
  bag?: number;
  bagColor?: string;
  packages: string[];
  complement?: string;
  waze?: string;
}
export interface CaronaSnapshot {
  v: 1;
  at: number;
  ended?: boolean;
  done: number;
  total: number;
  pendingStops: number;
  totalStops: number;
  current: CaronaStop | null;
  next: CaronaStop[];
}
export interface CaronaShare { sessionId: string; topic: string; key: string }

const LS_KEY = 'shosho-carona';
const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
const unb64url = (s: string) => {
  const b = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const randomToken = (bytes: number) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

export function loadShare(sessionId: string): CaronaShare | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const share = JSON.parse(raw) as CaronaShare;
    return share.sessionId === sessionId ? share : null;
  } catch { return null; }
}
export function createShare(sessionId: string): CaronaShare {
  const share = { sessionId, topic: `shosho-${randomToken(12)}`, key: randomToken(16) };
  try { localStorage.setItem(LS_KEY, JSON.stringify(share)); } catch { /* segue sem salvar */ }
  return share;
}
export function clearShare() {
  try { localStorage.removeItem(LS_KEY); } catch { /* nada */ }
}
export function shareLink(share: CaronaShare): string {
  return `${location.origin}${location.pathname}#carona=${share.topic}.${share.key}`;
}
export function parseShareHash(hash: string): { topic: string; key: string } | null {
  const m = hash.match(/^#carona=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  return m ? { topic: m[1], key: m[2] } : null;
}

async function aesKey(key: string) {
  return crypto.subtle.importKey('raw', unb64url(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptSnapshot(snapshot: CaronaSnapshot, key: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(snapshot));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(key), data);
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv); out.set(new Uint8Array(cipher), iv.length);
  return b64url(out);
}
export async function decryptSnapshot(text: string, key: string): Promise<CaronaSnapshot> {
  const bytes = unb64url(text.trim());
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await aesKey(key), bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(plain)) as CaronaSnapshot;
}

export function buildSnapshot(s: Session, ended = false): CaronaSnapshot {
  const all = orderedStops(s);
  const total = all.reduce((n, st) => n + st.packages.length, 0);
  const done = all.reduce((n, st) => n + st.packages.filter((p) => p.status !== 'pending').length, 0);
  const describe = (id: string, withWaze: boolean): CaronaStop => {
    const st = s.stops[id];
    const a = effectiveAddress(st);
    const bag = physicalBag(s, id);
    return {
      pos: s.plan.order.indexOf(id) + 1,
      street: a.number ? `${a.street}, ${a.number}` : a.street,
      district: a.district || a.city || '',
      bag: bag?.index,
      bagColor: bag ? colorOf(bag.colorKey).name : undefined,
      packages: st.packages.filter((p) => p.status === 'pending').map(shortLabel),
      complement: [st.complement, st.notes].filter(Boolean).join(' · ') || undefined,
      waze: withWaze ? wazeLink(st).url : undefined,
    };
  };
  const curId = currentStopId(s);
  const visits = pendingVisits(s).filter((id) => id !== curId);
  return {
    v: 1,
    at: Date.now(),
    ended,
    done,
    total,
    pendingStops: all.filter(isPending).length,
    totalStops: all.length,
    current: !ended && curId && isPending(s.stops[curId]) ? describe(curId, true) : null,
    next: ended ? [] : visits.slice(0, 3).map((id) => describe(id, false)),
  };
}

// Servidores publicos do mesmo sistema de mensagens. Publicamos em todos e
// assinamos todos: se um cair, outro entrega. O conteudo vai cifrado.
const SERVERS = [
  'https://ntfy.envs.net',
  'https://ntfy.tedomum.fr',
  'https://ntfy.adminforge.de',
  'https://ntfy.jae.fi',
  'https://ntfy.hostux.net',
];

async function publishTo(server: string, topic: string, body: string): Promise<void> {
  const res = await fetch(`${server}/${topic}`, {
    method: 'POST',
    body,
    headers: { Priority: 'min', Cache: 'yes' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`${server} ${res.status}`);
}

export async function publishSnapshot(share: CaronaShare, snapshot: CaronaSnapshot): Promise<void> {
  const body = await encryptSnapshot(snapshot, share.key);
  const results = await Promise.allSettled(SERVERS.map((s) => publishTo(s, share.topic, body)));
  if (!results.some((r) => r.status === 'fulfilled')) throw new Error('nenhum canal respondeu');
}

/** Assina as atualizações em todos os servidores; devolve a função de cancelar. */
export function subscribeSnapshots(topic: string, key: string, onSnapshot: (s: CaronaSnapshot) => void, onError: () => void): () => void {
  let closed = false;
  let lastAt = 0;
  const handle = async (text: string) => {
    try {
      const snap = await decryptSnapshot(text, key);
      if (!closed && snap.at > lastAt) { lastAt = snap.at; onSnapshot(snap); }
    } catch { /* mensagem de outra origem ou chave errada: ignora */ }
  };
  const pollOne = async (server: string) => {
    const res = await fetch(`${server}/${topic}/json?poll=1&since=12h`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(String(res.status));
    const lines = (await res.text()).split('\n').filter(Boolean);
    for (const line of lines) {
      const msg = JSON.parse(line) as { event?: string; message?: string };
      if (msg.event === 'message' && msg.message) await handle(msg.message);
    }
  };
  const pollAll = async () => {
    const results = await Promise.allSettled(SERVERS.map(pollOne));
    if (!closed && !results.some((r) => r.status === 'fulfilled')) onError();
  };
  void pollAll();
  const streams = SERVERS.map((server) => {
    const es = new EventSource(`${server}/${topic}/sse`);
    es.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as { event?: string; message?: string };
        if (msg.event === 'message' && msg.message) void handle(msg.message);
      } catch { /* ignora */ }
    };
    return es;
  });
  const timer = window.setInterval(() => { void pollAll(); }, 10000);
  return () => { closed = true; streams.forEach((es) => es.close()); window.clearInterval(timer); };
}
