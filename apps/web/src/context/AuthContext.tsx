import {createContext, useCallback, useContext, useEffect, useState, type ReactNode} from 'react';
import {apiFetch, setMemorySessionToken} from '../lib/api.js';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  cpf: string | null;
  phone: string | null;
  avatarDataUrl: string | null;
  isOwner: boolean;
  mustChangePassword: boolean;
  hasPin: boolean;
  roleId: string;
  roleCode: string;
  roleName: string;
  isAdminAreaAllowed: boolean;
  permissions: string[];
}

interface SetupStatusResponse {
  needsSetup: boolean;
  hasCompany: boolean;
  hasOwner: boolean;
}

interface AuthContextValue {
  isLoading: boolean;
  needsSetup: boolean;
  user: AuthUser | null;
  hasPermission: (permissionKey: string) => boolean;
  applySession: (user: AuthUser, sessionToken?: string) => void;
  updateCurrentUser: (user: AuthUser) => void;
  markSetupCompleted: () => void;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  const [isLoading, setIsLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);

  const refreshSession = useCallback(async () => {
    setIsLoading(true);
    try {
      const setup = await apiFetch<SetupStatusResponse>('/api/v1/setup/status', {
        cache: 'no-store',
      });
      setNeedsSetup(setup.needsSetup);
      if (setup.needsSetup) {
        setUser(null);
        setMemorySessionToken(null);
        return;
      }

      try {
        const me = await apiFetch<{user: AuthUser}>('/api/v1/auth/me', {
          cache: 'no-store',
        });
        setUser(me.user);
      } catch {
        setUser(null);
        setMemorySessionToken(null);
      }
    } catch {
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const applySession = useCallback(
    (nextUser: AuthUser, sessionToken?: string) => {
      if (user && user.id !== nextUser.id) {
        try {
          localStorage.removeItem('zinc-pos-draft-v1');
        } catch {
          // ignore storage errors
        }
      }
      if (sessionToken) {
        setMemorySessionToken(sessionToken);
      }
      setNeedsSetup(false);
      setUser(nextUser);
    },
    [user],
  );

  const updateCurrentUser = useCallback((nextUser: AuthUser) => {
    setUser(nextUser);
  }, []);

  const markSetupCompleted = useCallback(() => {
    setNeedsSetup(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/v1/auth/logout', {method: 'POST'});
    } catch {
      // Limpar sessão local mesmo se o servidor estiver reiniciando
    } finally {
      try {
        localStorage.removeItem('zinc-pos-draft-v1');
      } catch {
        // ignore storage errors
      }
      setMemorySessionToken(null);
      setUser(null);
    }
  }, []);

  const hasPermission = useCallback(
    (permissionKey: string) => {
      if (!user) return false;
      if (user.isOwner) return true;
      return user.permissions.includes(permissionKey);
    },
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        isLoading,
        needsSetup,
        user,
        hasPermission,
        applySession,
        updateCurrentUser,
        markSetupCompleted,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider.');
  }
  return ctx;
}
