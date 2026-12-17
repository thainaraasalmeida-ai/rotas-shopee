import { effectiveAddress } from '../domain/address';
import { colorOf } from '../domain/colors';
import { shortLabel } from '../domain/packages';
import { wazeLink } from '../integrations/waze';
import mqtt from 'mqtt';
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
  const share = { sessionId, topic: `shosho-${randomToken(18)}`, key: randomToken(32) };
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

const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
  'wss://mqtt.eclipseprojects.io:443/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const mqttTopic = (topic: string) => `shosho-carona/${topic}`;

function publishTo(broker: string, topic: string, body: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const client = mqtt.connect(broker, { connectTimeout: 6000, reconnectPeriod: 0, clean: true });
    const timeout = setTimeout(() => { client.end(true); reject(new Error('tempo esgotado ao publicar')); }, 8000);
    const done = (fn: () => void) => { clearTimeout(timeout); fn(); };
    client.once('error', (e) => { client.end(true); done(() => reject(e)); });
    client.once('connect', () => {
      client.publish(mqttTopic(topic), body, { qos: 1, retain: true }, (err) => {
        client.end(true);
        if (err) done(() => reject(err)); else done(resolve);
      });
    });
  });
}

export async function publishSnapshot(share: CaronaShare, snapshot: CaronaSnapshot): Promise<void> {
  const body = await encryptSnapshot(snapshot, share.key);
  const results = await Promise.allSettled(BROKERS.map((b) => publishTo(b, share.topic, body)));
  if (!results.some((r) => r.status === 'fulfilled')) throw new Error('nenhum canal respondeu');
}

/** Assina as atualizações em todos os canais; devolve a função de cancelar. */
export function subscribeSnapshots(topic: string, key: string, onSnapshot: (s: CaronaSnapshot) => void, onError: () => void): () => void {
  let closed = false;
  let lastAt = 0;
  let errors = 0;
  const clients = BROKERS.map((broker) => {
    const client = mqtt.connect(broker, { connectTimeout: 6000, reconnectPeriod: 3000, clean: true });
    client.on('connect', () => client.subscribe(mqttTopic(topic), { qos: 1 }));
    client.on('message', async (_t, payload) => {
      try {
        const snap = await decryptSnapshot(payload.toString(), key);
        if (!closed && snap.at > lastAt) { lastAt = snap.at; onSnapshot(snap); }
      } catch { /* mensagem de outra origem ou chave errada: ignora */ }
    });
    client.on('error', () => { errors += 1; if (!closed && errors >= BROKERS.length) onError(); });
    return client;
  });
  return () => { closed = true; clients.forEach((c) => c.end(true)); };
}
