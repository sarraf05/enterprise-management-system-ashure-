import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authApi, setAccessToken, setUnauthorizedHandler } from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const checkSession = useCallback(async () => {
    setLoading(true);
    try {
      const refreshed = await authApi.refresh();
      if (refreshed && refreshed.user) {
        setUser(refreshed.user);
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const login = useCallback(async (username, password) => {
    const data = await authApi.login(username, password);
    setUser(data.user);
    return data.user;
  }, []);

  const registerCompany = useCallback(async (payload) => {
    const data = await authApi.registerCompany(payload);
    setUser(data.user);
    return data.user;
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const data = await authApi.changePassword(currentPassword, newPassword);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout();
    setUser(null);
  }, []);

  const refreshMe = useCallback(async () => {
    const me = await authApi.me();
    setUser(me);
    return me;
  }, []);

  const isPatron = user?.role === 'Patron';
  const isLeader = user?.role === 'Leader';
  const isMember = user?.role === 'Member';
  const isAdminOrLeader = isPatron || isLeader;

  const hasPermission = useCallback(
    (flag) => {
      if (!user) return false;
      if (user.role === 'Patron' || user.role === 'Leader') return true;
      return Boolean(user.permissions?.[flag]);
    },
    [user]
  );

  const canCreateWorkItemType = useCallback(
    (type) => {
      if (!user) return false;
      if (user.role === 'Patron' || user.role === 'Leader') return true;
      if (type === 'Epic') return Boolean(user.permissions?.canCreateEpic);
      if (type === 'Feature') return Boolean(user.permissions?.canCreateFeature);
      if (type === 'UserStory') return Boolean(user.permissions?.canCreateUserStory);
      return true;
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: Boolean(user),
        isPatron,
        isLeader,
        isMember,
        isAdminOrLeader,
        hasPermission,
        canCreateWorkItemType,
        login,
        registerCompany,
        changePassword,
        logout,
        refreshMe,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
