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

  const completeOnboarding = useCallback(async (payload) => {
    const data = await authApi.completeOnboarding(payload);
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

  const hierarchyLevel = Number(
    user?.hierarchyLevel ?? (user?.role === 'Patron' ? 100 : user?.role === 'Leader' ? 45 : 25)
  );
  const scopeType = user?.scopeType || (hierarchyLevel >= 75 ? 'COMPANY' : hierarchyLevel >= 60 ? 'DEPARTMENT' : 'TEAM');
  const isPatron = user?.role === 'Patron' || Boolean(user?.isPatron) || hierarchyLevel >= 100;
  const isLeader = !isPatron && (user?.role === 'Leader' || hierarchyLevel >= 45);
  const isMember = !isPatron && !isLeader;
  const isAdminOrLeader = isPatron || isLeader;
  const canManageUsers = isPatron || hierarchyLevel >= 45;
  const canManageOrg = isPatron;
  const canViewSubordinateAudit = isPatron || Boolean(user?.permissions?.canViewSubordinateAudit) || Boolean(user?.canViewSubordinateAudit);
  const roleName = user?.roleName || (isPatron ? 'Patron' : isLeader ? 'Takım Lideri' : 'Ekip Üyesi');
  const roleColor = user?.roleColor || (isPatron ? '#0F172A' : isLeader ? '#0078D4' : '#64748B');
  const departments = Array.isArray(user?.departments) ? user.departments : [];
  const companyType = user?.companyType || 'general_custom';
  const companyTypeLabel = user?.companyTypeLabel || 'Genel İşletme';

  const hasPermission = useCallback(
    (flag) => {
      if (!user) return false;
      if (isPatron || hierarchyLevel >= 75) return true;
      if (flag === 'canViewSubordinateAudit') return canViewSubordinateAudit;
      if (user.role === 'Leader') return true;
      return Boolean(user.permissions?.[flag]);
    },
    [user, isPatron, hierarchyLevel, canViewSubordinateAudit]
  );

  const canActOn = useCallback(
    (target) => {
      if (!user || !target) return false;
      if (isPatron) return true;
      const targetLevel = Number(
        target.hierarchyLevel ?? (target.role === 'Patron' ? 100 : target.role === 'Leader' ? 45 : 25)
      );
      if (targetLevel >= hierarchyLevel) return false;
      if (scopeType === 'COMPANY') return true;
      if (scopeType === 'DEPARTMENT') {
        const myDeptIds = new Set(departments.map((d) => Number(d.id)));
        const tDepts = Array.isArray(target.departments) ? target.departments : [];
        if (tDepts.some((d) => myDeptIds.has(Number(d.id)))) return true;
        return Boolean(user.teamId && target.teamId && Number(user.teamId) === Number(target.teamId));
      }
      return Boolean(user.teamId && target.teamId && Number(user.teamId) === Number(target.teamId));
    },
    [user, isPatron, hierarchyLevel, scopeType, departments]
  );

  const canCreateWorkItemType = useCallback(
    (type) => {
      if (!user) return false;
      if (isPatron || isLeader) return true;
      if (type === 'Epic') return Boolean(user.permissions?.canCreateEpic);
      if (type === 'Feature') return Boolean(user.permissions?.canCreateFeature);
      if (type === 'UserStory') return Boolean(user.permissions?.canCreateUserStory);
      return true;
    },
    [user, isPatron, isLeader]
  );

  const needsOnboarding = Boolean(user && (user.mustChangePassword || user.profileCompleted === false));

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: Boolean(user),
        needsOnboarding,
        isPatron,
        isLeader,
        isMember,
        isAdminOrLeader,
        hierarchyLevel,
        scopeType,
        roleName,
        roleColor,
        departments,
        companyType,
        companyTypeLabel,
        canManageUsers,
        canManageOrg,
        canViewSubordinateAudit,
        hasPermission,
        canActOn,
        canCreateWorkItemType,
        login,
        registerCompany,
        changePassword,
        completeOnboarding,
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
