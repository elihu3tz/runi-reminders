import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { createDemoStore } from './data/demoStore.ts';
import { registerServiceWorker } from './push.ts';
import './styles.css';

// The app reads sample data for now. Next step: a store that reads the `data`
// branch through the GitHub API (see ARCHITECTURE.md). The Supabase version of
// this file lives in the option/supabase branch.
registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App store={createDemoStore()} vapidKey={import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined} />
  </StrictMode>,
);
