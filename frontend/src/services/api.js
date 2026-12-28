function resolveApiBaseUrl() {
  const configured = (import.meta.env?.VITE_API_URL || '').trim();
  if (!configured) return '/api';
  const normalized = configured.replace(/\/+$/, '');
  if (normalized.endsWith('/api')) return normalized;
  return normalized.startsWith('http') ? `${normalized}/api` : normalized;
}

const API_BASE_URL = resolveApiBaseUrl();

// Short-lived JWT Access Token is kept strictly in JS memory (never localStorage/sessionStorage)
let inMemoryAccessToken = null;
let onUnauthorizedCallback = null;
let refreshPromise = null;

export function setAccessToken(token) {
  inMemoryAccessToken = token || null;
}

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorizedCallback = fn;
}

const HTTP_STATUS_FALLBACKS = {
  400: 'Gönderilen bilgiler geçersiz. Lütfen alanları kontrol ediniz.',
  401: 'Oturumunuzun süresi dolmuş veya kimlik doğrulama başarısız.',
  403: 'Bu işlemi gerçekleştirme yetkiniz bulunmamaktadır.',
  404: 'İstenen kayıt bulunamadı.',
  409: 'İşlem mevcut kayıt durumuyla çakışıyor.',
  429: 'Çok fazla istek gönderildi. Lütfen kısa süre sonra tekrar deneyiniz.',
  500: 'Sunucu tarafında beklenmeyen bir hata oluştu. Lütfen daha sonra tekrar deneyiniz.',
};

async function parseErrorMessage(res, fallback) {
  try {
    const data = await res.json();
    if (data && typeof data === 'object') {
      if (typeof data.detail === 'string' && data.detail.trim()) return data.detail.trim();
      if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
      if (data.errors && typeof data.errors === 'object') {
        const firstErr = Object.values(data.errors)
          .flat()
          .find((v) => typeof v === 'string' && v.trim());
        if (firstErr) return firstErr.trim();
      }
      if (typeof data.title === 'string' && data.title.trim()) return data.title.trim();
    }
  } catch {
    // Non-JSON or empty error payload — fall through to localized status message
  }
  return HTTP_STATUS_FALLBACKS[res.status] || `${fallback} (HTTP ${res.status})`;
}

async function tryRefreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (!res.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const data = await res.json();
      inMemoryAccessToken = data.accessToken || null;
      return data;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function apiFetch(path, options = {}, { retryOn401 = true, skipAuth = false } = {}) {
  const headers = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers || {}),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (!skipAuth && inMemoryAccessToken) {
    headers.Authorization = `Bearer ${inMemoryAccessToken}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !skipAuth && retryOn401) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed && refreshed.accessToken) {
      headers.Authorization = `Bearer ${refreshed.accessToken}`;
      return fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers,
        credentials: 'include',
      });
    }
    if (onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
  }

  return res;
}

/**
 * Unified request helper: centralizes auth headers, JSON serialization,
 * RFC 7807 ProblemDetails / localized Turkish HTTP status error parsing,
 * and automatic one-shot refresh on 401.
 */
async function apiRequest(path, { method = 'GET', body, headers, fallbackError = 'İşlem gerçekleştirilemedi', retryOn401 = true, skipAuth = false } = {}) {
  const options = { method, headers };
  if (body !== undefined) {
    options.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await apiFetch(path, options, { retryOn401, skipAuth });
  if (!res.ok) {
    let errCode = null;
    try {
      const cloneData = await res.clone().json();
      if (cloneData && typeof cloneData.code === 'string') errCode = cloneData.code;
    } catch {
      // ignore non-JSON
    }
    const err = new Error(await parseErrorMessage(res, fallbackError));
    err.status = res.status;
    if (errCode) err.code = errCode;
    throw err;
  }
  if (res.status === 204) return null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json') || contentType.includes('application/problem+json')) {
    return res.json();
  }
  return null;
}

export const authApi = {
  async registerCompany(payload) {
    const data = await apiRequest('/auth/register-company', {
      method: 'POST',
      body: payload,
      skipAuth: true,
      retryOn401: false,
      fallbackError: 'Şirket ve yönetici hesabı oluşturulamadı',
    });
    setAccessToken(data?.accessToken);
    return data;
  },

  async login(username, password) {
    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body: { username, password },
      skipAuth: true,
      retryOn401: false,
      fallbackError: 'Giriş başarısız',
    });
    setAccessToken(data?.accessToken);
    return data;
  },

  async refresh() {
    return tryRefreshAccessToken();
  },

  async logout() {
    await apiFetch('/auth/logout', { method: 'POST' }, { retryOn401: false }).catch(() => {});
    setAccessToken(null);
  },

  me: () => apiRequest('/auth/me', { fallbackError: 'Kullanıcı bilgisi alınamadı' }),

  async changePassword(currentPassword, newPassword) {
    const data = await apiRequest('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
      fallbackError: 'Şifre değiştirilemedi',
    });
    if (data?.accessToken) setAccessToken(data.accessToken);
    return data;
  },

  async completeOnboarding(payload) {
    const data = await apiRequest('/auth/complete-onboarding', {
      method: 'POST',
      body: payload,
      fallbackError: 'Profil kurulumu tamamlanamadı',
    });
    if (data?.accessToken) setAccessToken(data.accessToken);
    return data;
  },
};

export const orgPresetsApi = {
  getAll: () =>
    apiRequest('/org-presets', {
      skipAuth: true,
      retryOn401: false,
      fallbackError: 'Sektör şablonları yüklenemedi',
    }),
};

export const overviewApi = {
  get: () => apiRequest('/overview', { fallbackError: 'Genel bakış verileri yüklenemedi' }),
};

export const profileApi = {
  update: (payload) =>
    apiRequest('/profile', {
      method: 'PATCH',
      body: payload,
      fallbackError: 'Profil güncellenemedi',
    }),
};

export const orgSettingsApi = {
  get: () => apiRequest('/organization/settings', { fallbackError: 'Şirket ayarları yüklenemedi' }),
  update: (payload) =>
    apiRequest('/organization/settings', {
      method: 'PATCH',
      body: payload,
      fallbackError: 'Şirket ayarları güncellenemedi',
    }),
  getChart: () => apiRequest('/organization/chart', { fallbackError: 'Organizasyon şeması yüklenemedi' }),
};

export const departmentsApi = {
  getAll: ({ includeInactive = false } = {}) =>
    apiRequest(`/departments${includeInactive ? '?includeInactive=1' : ''}`, {
      fallbackError: 'Departmanlar yüklenemedi',
    }),
  create: (payload) =>
    apiRequest('/departments', {
      method: 'POST',
      body: payload,
      fallbackError: 'Departman oluşturulamadı',
    }),
  update: (id, payload) =>
    apiRequest(`/departments/${id}`, {
      method: 'PUT',
      body: payload,
      fallbackError: 'Departman güncellenemedi',
    }),
  archive: (id) =>
    apiRequest(`/departments/${id}`, {
      method: 'DELETE',
      fallbackError: 'Departman arşivlenemedi',
    }),
};

export const rolesApi = {
  getAll: () => apiRequest('/roles', { fallbackError: 'Roller yüklenemedi' }),
  create: (payload) =>
    apiRequest('/roles', {
      method: 'POST',
      body: payload,
      fallbackError: 'Rol oluşturulamadı',
    }),
  update: (id, payload) =>
    apiRequest(`/roles/${id}`, {
      method: 'PUT',
      body: payload,
      fallbackError: 'Rol güncellenemedi',
    }),
  remove: (id) =>
    apiRequest(`/roles/${id}`, {
      method: 'DELETE',
      fallbackError: 'Rol silinemedi',
    }),
};

export const tagsApi = {
  getAll: () => apiRequest('/tags', { fallbackError: 'Etiketler yüklenemedi' }),

  create: (payload) =>
    apiRequest('/tags', {
      method: 'POST',
      body: payload,
      fallbackError: 'Etiket oluşturulamadı',
    }),

  remove: (id) =>
    apiRequest(`/tags/${id}`, {
      method: 'DELETE',
      fallbackError: 'Etiket silinemedi',
    }),
};

export const usersApi = {
  getAll: (options = {}) => {
    const scope = typeof options === 'string' ? options : options?.scope;
    const qs = scope ? `?scope=${encodeURIComponent(scope)}` : '';
    return apiRequest(`/users${qs}`, { fallbackError: 'Kullanıcılar yüklenemedi' });
  },

  getDirectory: () =>
    apiRequest('/users?scope=directory', { fallbackError: 'Çalışan rehberi yüklenemedi' }),

  create: (userData) =>
    apiRequest('/users', { method: 'POST', body: userData, fallbackError: 'Kullanıcı oluşturulamadı' }),

  updateStatus: (id, isActive) =>
    apiRequest(`/users/${id}/status`, {
      method: 'PUT',
      body: { isActive },
      fallbackError: 'Kullanıcı durumu güncellenemedi',
    }),

  resetPassword: (id, newPassword) =>
    apiRequest(`/users/${id}/reset-password`, {
      method: 'POST',
      body: { newPassword },
      fallbackError: 'Şifre sıfırlanamadı',
    }),

  updatePermissions: (id, permissions) =>
    apiRequest(`/users/${id}/permissions`, {
      method: 'PUT',
      body: permissions,
      fallbackError: 'Yetkiler güncellenemedi',
    }),

  update: (id, payload) =>
    apiRequest(`/users/${id}`, {
      method: 'PUT',
      body: payload,
      fallbackError: 'Kullanıcı bilgileri güncellenemedi',
    }),

  updateTags: (id, tagIds) =>
    apiRequest(`/users/${id}/tags`, {
      method: 'PUT',
      body: { tagIds },
      fallbackError: 'Kullanıcı etiketleri güncellenemedi',
    }),

  updateDepartments: (id, departments) =>
    apiRequest(`/users/${id}/departments`, {
      method: 'PUT',
      body: { departments },
      fallbackError: 'Kullanıcı departmanları güncellenemedi',
    }),

  getMemberships: (id) =>
    apiRequest(`/users/${id}/memberships`, {
      fallbackError: 'Ekip üyelikleri alınamadı',
    }),

  manageTeamMembership: (id, payload) =>
    apiRequest(`/users/${id}/teams`, {
      method: 'POST',
      body: payload,
      fallbackError: 'Ekip üyeliği güncellenemedi',
    }),

  updateDailyLimit: (id, dailyLimit) =>
    apiRequest(`/users/${id}/daily-limit`, {
      method: 'PATCH',
      body: {
        dailyLimit:
          dailyLimit === null || dailyLimit === undefined || dailyLimit === ''
            ? null
            : Number(dailyLimit),
      },
      fallbackError: 'Günlük limit güncellenemedi',
    }),

  getAuditLogs: (limit = 50) => {
    const clamped = Math.max(1, Math.min(50, Number(limit) || 50));
    return apiRequest(`/audit-logs?limit=${encodeURIComponent(clamped)}`, {
      fallbackError: 'Denetim kayıtları yüklenemedi',
    });
  },
};

export const auditApi = {
  getChanges: (scope = 'all', limit = 80) => {
    const clamped = Math.max(1, Math.min(150, Number(limit) || 80));
    return apiRequest(
      `/audit-logs/changes?scope=${encodeURIComponent(scope || 'all')}&limit=${encodeURIComponent(clamped)}`,
      { fallbackError: 'Değişiklik geçmişi yüklenemedi' }
    );
  },

  markSeen: () =>
    apiRequest('/audit-logs/mark-seen', {
      method: 'POST',
      fallbackError: 'Okundu bilgisi güncellenemedi',
    }),
};

export const teamsApi = {
  getAll: () => apiRequest('/teams', { fallbackError: 'Ekipler yüklenemedi' }),

  getById: (id) => apiRequest(`/teams/${id}`, { fallbackError: 'Ekip bulunamadı' }),

  create: (teamData) =>
    apiRequest('/teams', { method: 'POST', body: teamData, fallbackError: 'Ekip oluşturulamadı' }),

  update: (id, teamData) =>
    apiRequest(`/teams/${id}`, { method: 'PUT', body: teamData, fallbackError: 'Ekip güncellenemedi' }),

  assignLeader: (teamId, payload) =>
    apiRequest(`/teams/${teamId}/leader`, {
      method: 'POST',
      body: payload,
      fallbackError: 'Ekip liderliği güncellenemedi',
    }),

  getDirectory: () => apiRequest('/teams/directory', { fallbackError: 'Ekip rehberi yüklenemedi' }),

  getMembers: (teamId) =>
    apiRequest(`/teams/${teamId}/members`, { fallbackError: 'Ekip üyeleri yüklenemedi' }),

  getTransparencySummary: (teamId, range = 'sprint') =>
    apiRequest(`/teams/${teamId}/transparency-summary?range=${encodeURIComponent(range || 'sprint')}`, {
      fallbackError: 'Ekip şeffaflık özeti yüklenemedi',
    }),
};

export const organizationsApi = {
  getTransparencySummary: (period = 'active') =>
    apiRequest(`/organizations/transparency-summary?period=${encodeURIComponent(period || 'active')}`, {
      fallbackError: 'Şirket geneli ekip şeffaflık özeti yüklenemedi',
    }),
};

export const sprintsApi = {
  getByTeamId: (teamId) =>
    apiRequest(`/teams/${teamId}/sprints`, { fallbackError: 'Sprintler yüklenemedi' }),

  create: (sprintData) =>
    apiRequest('/sprints', { method: 'POST', body: sprintData, fallbackError: 'Sprint oluşturulamadı' }),

  close: (sprintId, targetSprintId = null) =>
    apiRequest(`/sprints/${sprintId}/close`, {
      method: 'POST',
      body: { targetSprintId },
      fallbackError: 'Sprint kapatılamadı',
    }),

  reopen: (sprintId) =>
    apiRequest(`/sprints/${sprintId}/reopen`, {
      method: 'POST',
      fallbackError: 'Sprint yeniden açılamadı',
    }),
};

export const workItemsApi = {
  getByTeamId: (teamId) =>
    apiRequest(`/teams/${teamId}/workitems`, { fallbackError: 'İş öğeleri yüklenemedi' }),

  getById: (id) =>
    apiRequest(`/workitems/${id}`, { fallbackError: 'İş öğesi bulunamadı' }),

  create: (workItemData) =>
    apiRequest('/workitems', { method: 'POST', body: workItemData, fallbackError: 'İş öğesi oluşturulamadı' }),

  update: (id, updateData) =>
    apiRequest(`/workitems/${id}`, { method: 'PUT', body: updateData, fallbackError: 'İş öğesi güncellenemedi' }),

  getComments: (id) =>
    apiRequest(`/workitems/${id}/comments`, { fallbackError: 'Yorumlar yüklenemedi' }),

  addComment: (id, { content }) =>
    apiRequest(`/workitems/${id}/comments`, {
      method: 'POST',
      body: { content },
      fallbackError: 'Yorum eklenemedi',
    }),

  getActivities: (id) =>
    apiRequest(`/workitems/${id}/activities`, { fallbackError: 'Aktivite geçmişi yüklenemedi' }),
};

export const dependenciesApi = {
  getByTeamId: (teamId) =>
    apiRequest(`/teams/${teamId}/dependencies`, { fallbackError: 'Bağımlılıklar yüklenemedi' }),

  createForWorkItem: (workItemId, payload) =>
    apiRequest(`/workitems/${workItemId}/dependencies`, {
      method: 'POST',
      body: payload,
      fallbackError: 'Bağımlılık oluşturulamadı',
    }),

  updateStatus: (dependencyId, status) =>
    apiRequest(`/dependencies/${dependencyId}/status`, {
      method: 'PATCH',
      body: { status },
      fallbackError: 'Bağımlılık durumu güncellenemedi',
    }),
};

export const notificationsApi = {
  getAll: () => apiRequest('/notifications', { fallbackError: 'Bildirimler yüklenemedi' }),

  markRead: (id) =>
    apiRequest(`/notifications/${id}/read`, {
      method: 'PATCH',
      fallbackError: 'Bildirim okundu olarak işaretlenemedi',
    }),

  markAllRead: () =>
    apiRequest('/notifications/read-all', {
      method: 'PATCH',
      fallbackError: 'Bildirimler okundu olarak işaretlenemedi',
    }),
};

export const messagesApi = {
  getUnreadCount: () =>
    apiRequest('/messages/unread-count', { fallbackError: 'Okunmamış mesaj sayısı alınamadı' }),

  getThreads: (folder = 'inbox', search = '', pageSize = 50) => {
    const params = new URLSearchParams();
    params.set('folder', folder || 'inbox');
    if (search && search.trim()) params.set('search', search.trim());
    params.set('pageSize', String(Math.max(1, Math.min(50, Number(pageSize) || 50))));
    return apiRequest(`/messages/threads?${params.toString()}`, {
      fallbackError: 'Mesaj konuları yüklenemedi',
    });
  },

  getThread: (threadId) =>
    apiRequest(`/messages/threads/${threadId}`, { fallbackError: 'Mesaj konusu açılamadı' }),

  createThread: (payload) =>
    apiRequest('/messages/threads', {
      method: 'POST',
      body: payload,
      fallbackError: 'Yeni mesaj gönderilemedi',
    }),

  reply: (threadId, payload) =>
    apiRequest(`/messages/threads/${threadId}/reply`, {
      method: 'POST',
      body: payload,
      fallbackError: 'Yanıt gönderilemedi',
    }),

  markRead: (threadId) =>
    apiRequest(`/messages/threads/${threadId}/read`, {
      method: 'PATCH',
      fallbackError: 'Konu okundu olarak işaretlenemedi',
    }),

  autocomplete: (type = 'user', q = '') => {
    const params = new URLSearchParams({ type, q: q || '' });
    return apiRequest(`/messages/autocomplete?${params.toString()}`, {
      fallbackError: 'Öneriler alınamadı',
    });
  },
};
