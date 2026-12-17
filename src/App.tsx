import { useEffect, useState } from 'react';
import { useStore } from './store/store';
import './ui/shosho/shosho.css';
import { storageAvailable } from './store/persistence';
import { DeliveryScreen } from './ui/screens/DeliveryScreen';
import { ImportScreen } from './ui/screens/ImportScreen';
import { ReportScreen } from './ui/screens/ReportScreen';
import { ErrorBoundary } from './ui/components/ErrorBoundary';
import { ScanGoScreen } from './ui/screens/ScanGoScreen';
import { NearbyScreen } from './ui/screens/NearbyScreen';
import { RouteScreen } from './ui/screens/RouteScreen';
import { SortScreen } from './ui/screens/SortScreen';
import { Icon, type IconName } from './ui/components/Icon';
import { parseShareHash } from './services/carona';
import { NavigatorScreen } from './ui/screens/NavigatorScreen';

type Tab = 'importar' | 'separar' | 'entregar' | 'perto' | 'ler' | 'rota' | 'relatorio';
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'importar', label: 'Arquivo', icon: 'file' },
  { id: 'separar', label: 'Carregar', icon: 'bag' },
  { id: 'rota', label: 'Rota', icon: 'map' },
  { id: 'entregar', label: 'Entregar', icon: 'nav' },
  { id: 'perto', label: 'Perto de mim', icon: 'pin' },
  { id: 'ler', label: 'Ler e ir', icon: 'scan' },
  { id: 'relatorio', label: 'Resumo', icon: 'report' },
];

function readHash(): Tab | null {
  const h = location.hash.replace('#', '') as Tab;
  return TABS.some((t) => t.id === h) ? h : null;
}

export default function App() {
  const carona = parseShareHash(location.hash);
  const sessionId = useStore((s) => s.session?.id);
  const montagemOrder = useStore((s) => s.session?.montagemOrder);
  useEffect(() => {
    if (!carona && sessionId && !montagemOrder) useStore.getState().followMontagem();
  }, [carona, sessionId, montagemOrder]);
  if (carona) {
    return (
      <div className="app">
        <header className="top">
          <b className="wordmark"><span className="brand-icon"><Icon name="nav" size={20}/></span>Sho<span>Sho</span></b>
          <span className="city">Navegando com a Thai</span>
        </header>
        <main><NavigatorScreen topic={carona.topic} keyValue={carona.key} /></main>
      </div>
    );
  }
  const session = useStore((s) => s.session);
  const [tab, setTab] = useState<Tab>(() => readHash() ?? (session ? 'entregar' : 'importar'));
  const [saved,setSaved] = useState('');
  const [storageOk,setStorageOk] = useState(storageAvailable);
  useEffect(() => {
    const failed = () => setStorageOk(false);
    const ok = () => {
      setStorageOk(true);
      setSaved(new Date().toLocaleTimeString('pt-BR'));
    };
    window.addEventListener('shosho-storage-error',failed);
    window.addEventListener('shosho-storage-ok',ok);
    return () => { window.removeEventListener('shosho-storage-error',failed); window.removeEventListener('shosho-storage-ok',ok); };
  },[]);

  // Rotas salvas antes da versão com pontos de coleta: calcula os grupos especiais sem mexer no progresso.
  useEffect(() => {
    const s = useStore.getState().session;
    if (s && s.specials === undefined) useStore.getState().applyAutoSpecials();
  }, []);

  useEffect(() => {
    const h = () => { const t = readHash(); if (t) setTab(t); };
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  const go = (t: Tab) => {
    setTab(t);
    try { history.replaceState(null, '', `#${t}`); } catch { /* sandbox */ }
    window.scrollTo({ top: 0 });
  };

  const active: Tab = !session && tab !== 'importar' ? 'importar' : tab;

  return (
    <div className="app">
      <header className="top">
        <b className="wordmark"><span className="brand-icon"><Icon name="nav" size={20}/></span>Sho<span>Sho</span></b>
        <span className="city"><Icon name="pin" size={15}/> {session && storageOk && saved ? '✓ Salvo neste aparelho · '+saved : 'Ipatinga · v'+__BUILD__}</span>
      </header>
      {!storageOk ? <div className="ss-save-err" role="alert">⚠ O iPhone não conseguiu salvar a última ação. Não feche a ShoSho: vá em Resumo e salve uma cópia de segurança agora.</div> : null}
      <main>
        {active === 'importar' && <ImportScreen onDone={() => go(useStore.getState().session?.plan.order.length === 1 ? 'separar' : 'rota')} />}
        {active === 'separar' && session && <ErrorBoundary key="c" name="Carregar"><SortScreen /></ErrorBoundary>}
        {active === 'entregar' && session && <ErrorBoundary key="e" name="Entregar"><DeliveryScreen /></ErrorBoundary>}
        {active === 'perto' && session && <ErrorBoundary key="p" name="Perto de mim"><NearbyScreen onGo={() => go('entregar')} /></ErrorBoundary>}
        {active === 'ler' && session && <ErrorBoundary key="l" name="Ler e ir"><ScanGoScreen onGo={() => go('entregar')} /></ErrorBoundary>}
        {active === 'rota' && session && <ErrorBoundary key="r" name="Rota"><RouteScreen onBuilt={() => go('separar')} /></ErrorBoundary>}
        {active === 'relatorio' && session && <ReportScreen />}
      </main>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} aria-current={active === t.id ? 'page' : undefined} className={active === t.id ? 'on' : ''} disabled={!session && t.id !== 'importar'} onClick={() => go(t.id)}>
            <span className="ic"><Icon name={t.icon}/></span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
