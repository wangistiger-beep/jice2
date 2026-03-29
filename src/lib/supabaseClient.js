import { createClient } from '@supabase/supabase-js';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const hasSupabaseAnonKey = Boolean(supabaseAnonKey);

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('[supabase] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY');
}

console.log('[supabase] client init', { hasUrl: Boolean(supabaseUrl), hasAnonKey: Boolean(supabaseAnonKey) });

const globalKey = '__app_supabase_client__';
const globalMarkerKey = '__app_supabase_client_has_custom_fetch__';
const markerValue = 'custom_fetch_v2';

function supabaseFetchWithTimeout(input, init) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  const startedAt = performance.now();

  const url = typeof input === 'string' ? input : input?.url;
  const method = init?.method || 'GET';
  if (url) {
    console.log('[supabase fetch]', method, url);
  }

  return fetch(input, {
    ...init,
    signal: controller.signal
  })
    .then((res) => {
      const ms = Math.round(performance.now() - startedAt);
      if (url) console.log('[supabase fetch done]', method, res.status, `${ms}ms`, url);
      return res;
    })
    .catch((err) => {
      const ms = Math.round(performance.now() - startedAt);
      if (url) console.error('[supabase fetch error]', method, err?.name || 'Error', `${ms}ms`, url);
      throw err;
    })
    .finally(() => clearTimeout(timeoutId));
}

const shouldRecreate = !globalThis[globalKey] || globalThis[globalMarkerKey] !== markerValue;

export const supabase = shouldRecreate
  ? createClient(supabaseUrl, supabaseAnonKey, {
      global: {
        fetch: supabaseFetchWithTimeout
      }
    })
  : globalThis[globalKey];

if (shouldRecreate) {
  globalThis[globalKey] = supabase;
  globalThis[globalMarkerKey] = markerValue;
}
