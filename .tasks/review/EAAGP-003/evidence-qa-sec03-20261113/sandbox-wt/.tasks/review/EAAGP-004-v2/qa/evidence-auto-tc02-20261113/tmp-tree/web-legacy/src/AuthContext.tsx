import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

interface AuthState {
  loading: boolean;
  authed: boolean;
  userId: string | null;
  roles: string[];
  isAdmin: boolean;
}

const AuthContext = createContext<AuthState>({
  loading: true,
  authed: false,
  userId: null,
  roles: [],
  isAdmin: false,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    loading: true,
    authed: false,
    userId: null,
    roles: [],
    isAdmin: false,
  });

  useEffect(() => {
    api<{ userId?: string; sub?: string; roles?: string[] }>('/auth/me')
      .then((r) => {
        const roles = r.roles ?? [];
        setState({
          loading: false,
          authed: true,
          userId: r.userId ?? r.sub ?? null,
          roles,
          isAdmin: roles.includes('admin'),
        });
      })
      .catch(() => setState({ loading: false, authed: false, userId: null, roles: [], isAdmin: false }));
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
