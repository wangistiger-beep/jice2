import { createContext, useContext, useMemo, useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';

const AuthContext = createContext();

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

async function fetchProfileById(userId, accessToken) {
  const base = getSupabaseRestBaseUrl();
  const anonKey = getSupabaseAnonKey();

  const url = new URL(`${base}/profiles`);
  url.searchParams.set('select', 'id,username,role,status');
  url.searchParams.set('id', `eq.${userId}`);
  url.searchParams.set('limit', '1');

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken || anonKey}`
    }
  });

  const text = await res.text();
  const data = text ? (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })() : null;

  if (!res.ok) {
    const message = (data && typeof data === 'object' && 'message' in data && data.message)
      ? data.message
      : `Request failed: ${res.status}`;
    throw new Error(message);
  }

  const row = Array.isArray(data) ? data[0] : null;
  return row || null;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessToken, setAccessToken] = useState(null);

  const hydrateUserFromSession = useCallback(async (session) => {
    if (!session?.user) {
      setUser(null);
      setAccessToken(null);
      return;
    }

    const authUser = session.user;
    setAccessToken(session.access_token || null);
    try {
      const profile = await fetchProfileById(authUser.id, session.access_token);
      if (!profile) throw new Error('profile not found');

      setUser({
        id: profile.id,
        username: profile.username || authUser.email,
        email: authUser.email,
        role: profile.role,
        status: profile.status
      });
    } catch {
      setUser({
        id: authUser.id,
        username: authUser.email,
        email: authUser.email,
        role: 'user',
        status: 'pending'
      });
      return;
    }
  }, []);

  useEffect(() => {
    let ignore = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!ignore) {
          await hydrateUserFromSession(data.session);
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      await hydrateUserFromSession(session);
    });

    return () => {
      ignore = true;
      subscription?.unsubscribe();
    };
  }, [hydrateUserFromSession]);

  const login = async (email, password, isAdmin = false) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password
      });
      if (error) throw error;

      await hydrateUserFromSession(data.session);

      if (isAdmin) {
        const profile = await fetchProfileById(data.user.id, data.session?.access_token);
        if (!profile) throw new Error('账号未审核');
        if (profile.status !== 'approved') throw new Error('账号未审核');
        if (profile.role !== 'admin') throw new Error('需要管理员权限');
      } else {
        const profile = await fetchProfileById(data.user.id, data.session?.access_token);
        if (!profile) throw new Error('账号未审核');
        if (profile.status !== 'approved') throw new Error('账号未审核');
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  };

  const register = async (username, email, password) => {
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            username
          }
        }
      });
      if (error) throw error;
      if (!data.user) throw new Error('注册失败');

      await supabase.auth.signOut();
      return { success: true, message: '注册成功，请等待管理员审核' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setAccessToken(null);
  };

  const getToken = useCallback(() => accessToken, [accessToken]);

  const isAdmin = useMemo(() => user?.role === 'admin' && user?.status === 'approved', [user]);

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      login,
      register,
      logout,
      getToken,
      isAdmin
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
