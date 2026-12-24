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

async function parseErrorMessage(res, fallback) {
  try {
    const data = await res.json();
    if (data && data.message) return data.message;
  } catch {
    // ignore JSON parse error
  }
  return `${fallback} (HTTP ${res.status})`;
}

export const authApi = {
  async registerCompany(payload) {
    const res = await apiFetch(
      '/auth/register-company',
      { method: 'POST', body: JSON.stringify(payload) },
      { skipAuth: true, retryOn401: false }
    );
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Şirket ve yönetici hesabı oluşturulamadı'));
    }
    const data = await res.json();
    setAccessToken(data.accessToken);
    return data;
  },

  async login(username, password) {
    const res = await apiFetch(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ username, password }) },
      { skipAuth: true, retryOn401: false }
    );
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Giriş başarısız'));
    }
    const data = await res.json();
    setAccessToken(data.accessToken);
    return data;
  },

  async refresh() {
    return tryRefreshAccessToken();
  },

  async logout() {
    await apiFetch('/auth/logout', { method: 'POST' }, { retryOn401: false }).catch(() => {});
    setAccessToken(null);
  },

  async me() {
    const res = await apiFetch('/auth/me', { method: 'GET' });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Kullanıcı bilgisi alınamadı'));
    }
    return res.json();
  },

  async changePassword(currentPassword, newPassword) {
    const res = await apiFetch('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Şifre değiştirilemedi'));
    }
    const data = await res.json();
    if (data.accessToken) setAccessToken(data.accessToken);
    return data;
  },
};

export const usersApi = {
  async getAll() {
    const res = await apiFetch('/users');
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Kullanıcılar yüklenemedi'));
    return res.json();
  },

  async create(userData) {
    const res = await apiFetch('/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Kullanıcı oluşturulamadı'));
    return res.json();
  },

  async updateStatus(id, isActive) {
    const res = await apiFetch(`/users/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ isActive }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Kullanıcı durumu güncellenemedi'));
    return res.json();
  },

  async resetPassword(id, newPassword) {
    const res = await apiFetch(`/users/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Şifre sıfırlanamadı'));
    return res.json();
  },

  async updatePermissions(id, permissions) {
    const res = await apiFetch(`/users/${id}/permissions`, {
      method: 'PUT',
      body: JSON.stringify(permissions),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Yetkiler güncellenemedi'));
    return res.json();
  },

  async getAuditLogs(limit = 100) {
    const res = await apiFetch(`/audit-logs?limit=${encodeURIComponent(limit)}`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Denetim kayıtları yüklenemedi'));
    return res.json();
  },
};

export const teamsApi = {
  async getAll() {
    const res = await apiFetch('/teams');
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Ekipler yüklenemedi'));
    return res.json();
  },

  async getById(id) {
    const res = await apiFetch(`/teams/${id}`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Ekip bulunamadı'));
    return res.json();
  },

  async create(teamData) {
    const res = await apiFetch('/teams', {
      method: 'POST',
      body: JSON.stringify(teamData),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Ekip oluşturulamadı'));
    return res.json();
  },

  async update(id, teamData) {
    const res = await apiFetch(`/teams/${id}`, {
      method: 'PUT',
      body: JSON.stringify(teamData),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Ekip güncellenemedi'));
    return res.json();
  },

  async getDirectory() {
    const res = await apiFetch('/teams/directory');
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Ekip rehberi yüklenemedi'));
    return res.json();
  },

  async getMembers(teamId) {
    const res = await apiFetch(`/teams/${teamId}/members`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Ekip üyeleri yüklenemedi'));
    return res.json();
  },
};

export const sprintsApi = {
  async getByTeamId(teamId) {
    const res = await apiFetch(`/teams/${teamId}/sprints`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Sprintler yüklenemedi'));
    return res.json();
  },

  async create(sprintData) {
    const res = await apiFetch('/sprints', {
      method: 'POST',
      body: JSON.stringify(sprintData),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Sprint oluşturulamadı'));
    return res.json();
  },

  async close(sprintId, targetSprintId = null) {
    const res = await apiFetch(`/sprints/${sprintId}/close`, {
      method: 'POST',
      body: JSON.stringify({ targetSprintId }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Sprint kapatılamadı'));
    return res.json();
  },

  async reopen(sprintId) {
    const res = await apiFetch(`/sprints/${sprintId}/reopen`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Sprint yeniden açılamadı'));
    return res.json();
  },
};

export const workItemsApi = {
  async getByTeamId(teamId) {
    const res = await apiFetch(`/teams/${teamId}/workitems`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'İş öğeleri yüklenemedi'));
    return res.json();
  },

  async getById(id) {
    const res = await apiFetch(`/workitems/${id}`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'İş öğesi bulunamadı'));
    return res.json();
  },

  async create(workItemData) {
    const res = await apiFetch('/workitems', {
      method: 'POST',
      body: JSON.stringify(workItemData),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'İş öğesi oluşturulamadı'));
    return res.json();
  },

  async update(id, updateData) {
    const res = await apiFetch(`/workitems/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updateData),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'İş öğesi güncellenemedi'));
    return res.json();
  },

  async getComments(id) {
    const res = await apiFetch(`/workitems/${id}/comments`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Yorumlar yüklenemedi'));
    return res.json();
  },

  async addComment(id, { content }) {
    const res = await apiFetch(`/workitems/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Yorum eklenemedi'));
    return res.json();
  },

  async getActivities(id) {
    const res = await apiFetch(`/workitems/${id}/activities`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Aktivite geçmişi yüklenemedi'));
    return res.json();
  },
};

export const dependenciesApi = {
  async getByTeamId(teamId) {
    const res = await apiFetch(`/teams/${teamId}/dependencies`);
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bağımlılıklar yüklenemedi'));
    return res.json();
  },

  async createForWorkItem(workItemId, payload) {
    const res = await apiFetch(`/workitems/${workItemId}/dependencies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bağımlılık oluşturulamadı'));
    return res.json();
  },

  async updateStatus(dependencyId, status) {
    const res = await apiFetch(`/dependencies/${dependencyId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bağımlılık durumu güncellenemedi'));
    return res.json();
  },
};

export const notificationsApi = {
  async getAll() {
    const res = await apiFetch('/notifications');
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bildirimler yüklenemedi'));
    return res.json();
  },

  async markRead(id) {
    const res = await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bildirim okundu olarak işaretlenemedi'));
    return res.json();
  },

  async markAllRead() {
    const res = await apiFetch('/notifications/read-all', { method: 'PATCH' });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bildirimler okundu olarak işaretlenemedi'));
    return res.json();
  },
};
