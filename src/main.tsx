import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import { App } from './App.tsx';
import { Root } from './Root.tsx';
import { createDemoStore } from './data/demoStore.ts';
import { registerServiceWorker } from './push.ts';
import './styles.css';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const vapid = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

registerServiceWorker();

const root = createRoot(document.getElementById('root')!);
if (url && anonKey) {
  const sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  root.render(
    <StrictMode>
      <Root sb={sb} supabaseUrl={url} vapidKey={vapid} />
    </StrictMode>,
  );
} else {
  root.render(
    <StrictMode>
      <App store={createDemoStore()} vapidKey={undefined} />
    </StrictMode>,
  );
}
