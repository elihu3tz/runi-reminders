import { useEffect, useMemo, useState } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { App } from './App.tsx';
import { Login } from './components/Login.tsx';
import { createSupabaseStore } from './data/supabaseStore.ts';

/** Live mode: waits for a Supabase session, then shows the app. */
export function Root({ sb, supabaseUrl, vapidKey }: { sb: SupabaseClient; supabaseUrl: string; vapidKey?: string }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const store = useMemo(() => createSupabaseStore(sb, supabaseUrl), [sb, supabaseUrl]);

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [sb]);

  if (session === undefined) return <div className="splash" aria-busy="true" />;
  if (!session) return <Login sb={sb} />;
  return <App store={store} vapidKey={vapidKey} email={session.user.email} onSignOut={() => sb.auth.signOut()} />;
}
