import { useCallback, useEffect, useState } from 'react';
import { transformCaseToStartup } from '../lib/transform';

const memoryCache = new Map();

function cacheGet(key) {
  if (memoryCache.has(key)) return memoryCache.get(key);
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    memoryCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function cacheSet(key, value) {
  memoryCache.set(key, value);
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function withTimeout(promise, ms, label) {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      const err = new Error(`${label} timed out after ${ms}ms`);
      err.code = 'TIMEOUT';
      reject(err);
    }, ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

async function supabaseRestSelectWithAnon(tableOrView, { select = '*', filters = {}, orderBy, ascending = false, limit = 200 } = {}) {
  return supabaseRestSelect(tableOrView, { select, filters, orderBy, ascending, limit });
}

async function fetchIndustriesForCaseIds(caseIds) {
  const ids = (Array.isArray(caseIds) ? caseIds : []).filter(Boolean);
  if (ids.length === 0) return new Map();

  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

  if (!baseUrl || !anonKey) {
    throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY');
  }

  const url = new URL(`${baseUrl.replace(/\/$/, '')}/rest/v1/case_industries`);
  url.searchParams.set('select', 'case_id,industries(id,name,slug)');
  url.searchParams.set('case_id', `in.(${ids.join(',')})`);
  url.searchParams.set('limit', '1000');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`
      },
      signal: controller.signal
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase REST error ${res.status}: ${text || res.statusText}`);
    }

    const rows = await res.json();
    const map = new Map();
    for (const r of (Array.isArray(rows) ? rows : [])) {
      const caseId = r?.case_id;
      const industry = r?.industries;
      if (!caseId || !industry) continue;
      const list = map.get(caseId) || [];
      list.push(industry);
      map.set(caseId, list);
    }
    return map;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function supabaseRestSelect(tableOrView, { select = '*', filters = {}, orderBy, ascending = false, limit = 200 } = {}) {
  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

  if (!baseUrl || !anonKey) {
    throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY');
  }

  const url = new URL(`${baseUrl.replace(/\/$/, '')}/rest/v1/${tableOrView}`);
  url.searchParams.set('select', select);

  for (const [key, value] of Object.entries(filters)) {
    url.searchParams.set(key, value);
  }

  if (orderBy) {
    url.searchParams.set('order', `${orderBy}.${ascending ? 'asc' : 'desc'}`);
  }

  if (limit) {
    url.searchParams.set('limit', String(limit));
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`
      },
      signal: controller.signal
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase REST error ${res.status}: ${text || res.statusText}`);
    }

    return res.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

export function useSortedCases(sortBy, sortOrder) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const cacheKey = `cases:sorted:${String(sortBy)}:${String(sortOrder)}`;

  const fetchSortedCases = useCallback(async () => {
    try {
      const cached = cacheGet(cacheKey);
      if (cached && Array.isArray(cached) && cached.length > 0) {
        setItems(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);

      const orderAscending = String(sortOrder).toLowerCase() === 'asc';
      let orderBy = 'created_at';

      if (sortBy === 'publishDate') {
        orderBy = 'created_at';
      } else if (sortBy === 'totalViews') {
        orderBy = 'view_count';
      } else if (sortBy === 'weeklyViews') {
        orderBy = 'view_count';
      } else if (sortBy === 'monthlyViews') {
        orderBy = 'view_count';
      }

      const data = await withTimeout(
        supabaseRestSelectWithAnon('cases_with_stats', {
          select: 'id,title,logo,category,tags,case_type,profit_amount,loss_amount,market_potential_score,potential_scale,rebuild_potential,is_recommended,recommended_at,created_at,view_count,like_count,comment_count',
          filters: {
            status: 'eq.published'
          },
          orderBy,
          ascending: orderAscending,
          limit: 200
        }),
        11000,
        'fetchSortedCases'
      );

      const rows = Array.isArray(data) ? data : [];
      let industriesMap = new Map();
      try {
        industriesMap = await withTimeout(fetchIndustriesForCaseIds(rows.map(r => r?.id)), 11000, 'fetchIndustriesForSortedCases');
      } catch (e) {
        console.warn('[useSortedCases] industries fetch failed, continuing without industries', e);
      }

      const merged = rows.map((r) => ({
        ...r,
        industries: (industriesMap.get(r?.id) || []).map((it) => it?.name).filter(Boolean)
      }));

      const transformed = merged.map(transformCaseToStartup);
      setItems(transformed);
      cacheSet(cacheKey, transformed);
    } catch (e) {
      console.error('[useSortedCases] fetch error', e);
      setError(e);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [cacheKey, sortBy, sortOrder]);

  useEffect(() => {
    fetchSortedCases();
  }, [fetchSortedCases]);

  return { items, loading, error, refetch: fetchSortedCases };
}

export function useRecommendedCases() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const cacheKey = 'cases:recommended';

  const fetchRecommendedCases = useCallback(async () => {
    try {
      const cached = cacheGet(cacheKey);
      if (cached && Array.isArray(cached) && cached.length > 0) {
        setItems(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);

      const data = await withTimeout(
        supabaseRestSelectWithAnon('cases_with_stats', {
          select: 'id,title,logo,category,tags,case_type,profit_amount,loss_amount,market_potential_score,potential_scale,rebuild_potential,is_recommended,recommended_at,created_at,view_count,like_count,comment_count',
          filters: {
            status: 'eq.published',
            is_recommended: 'eq.true'
          },
          orderBy: 'recommended_at',
          ascending: false,
          limit: 3
        }),
        11000,
        'fetchRecommendedCases'
      );

      const rows = Array.isArray(data) ? data : [];
      let industriesMap = new Map();
      try {
        industriesMap = await withTimeout(fetchIndustriesForCaseIds(rows.map(r => r?.id)), 11000, 'fetchIndustriesForRecommendedCases');
      } catch (e) {
        console.warn('[useRecommendedCases] industries fetch failed, continuing without industries', e);
      }

      const merged = rows.map((r) => ({
        ...r,
        industries: (industriesMap.get(r?.id) || []).map((it) => it?.name).filter(Boolean)
      }));

      const transformed = merged.map(transformCaseToStartup);
      setItems(transformed);
      cacheSet(cacheKey, transformed);
    } catch (e) {
      console.error('[useRecommendedCases] fetch error', e);
      setError(e);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [cacheKey]);

  useEffect(() => {
    fetchRecommendedCases();
  }, [fetchRecommendedCases]);

  return { items, loading, error, refetch: fetchRecommendedCases };
}
