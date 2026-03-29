import { useCallback, useEffect, useState } from 'react';

function getSupabaseRestBaseUrl() {
  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  if (!baseUrl) throw new Error('Missing VITE_SUPABASE_URL');
  return `${baseUrl.replace(/\/$/, '')}/rest/v1`;
}

function getSupabaseAnonKey() {
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!anonKey) throw new Error('Missing VITE_SUPABASE_ANON_KEY');
  return anonKey;
}

async function supabaseRestRequest(pathWithQuery, { method = 'GET', token, body, timeoutMs = 15000 } = {}) {
  const base = getSupabaseRestBaseUrl();
  const anonKey = getSupabaseAnonKey();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${token || anonKey}`
    };

    const init = {
      method,
      headers,
      signal: controller.signal
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const res = await fetch(`${base}${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`, init);
    const text = await res.text();
    const data = text ? (() => {
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    })() : null;

    if (!res.ok) {
      const message = (data && typeof data === 'object' && 'message' in data && data.message)
        ? data.message
        : `Request failed: ${res.status}`;
      const err = new Error(message);
      err.status = res.status;
      err.data = data;
      throw err;
    }

    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function useTags() {
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const fetchTags = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await supabaseRestRequest('/cases?select=tags&status=eq.published&limit=500');
      const rows = Array.isArray(data) ? data : [];
      const set = new Set();
      for (const r of rows) {
        if (Array.isArray(r?.tags)) {
          for (const t of r.tags) {
            if (typeof t === 'string' && t.trim()) set.add(t.trim());
          }
        }
      }
      setTags(Array.from(set));
    } catch (e) {
      setError(e);
      setTags([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTags();
  }, [fetchTags]);

  return { tags, loading, error, refetch: fetchTags };
}
