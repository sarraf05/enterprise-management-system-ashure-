import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { orgPresetsApi, orgSettingsApi, departmentsApi, rolesApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  IconBuilding,
  IconShield,
  IconSliders,
  IconPlus,
  IconEdit,
  IconTrash,
  IconCheck,
  IconClose,
  IconCrown,
  IconAlert,
} from '../components/Icons';
import './CompanySettingsPage.css';

const SCOPE_OPTIONS = [
  { value: 'COMPANY', label: 'Tüm Şirket (COMPANY)' },
  { value: 'DEPARTMENT', label: 'Kendi Departmanı ve Altları (DEPARTMENT)' },
  { value: 'TEAM', label: 'Kendi Ekibi (TEAM)' },
];

function buildScopePreview(level, scopeType) {
  const lv = Number(level) || 1;
  const maxSub = Math.max(lv - 1, 0);
  if (lv >= 100) return 'Seviye 100 — Tüm şirket üzerinde mutlak yönetici yetkisi (Patron).';
  if (scopeType === 'COMPANY') {
    return `Seviye ${lv} — Tüm şirketteki ${maxSub} ve altı rolleri yönetebilir.`;
  }
  if (scopeType === 'DEPARTMENT') {
    return `Seviye ${lv} — Kendi departmanı ve alt departmanlarındaki ${maxSub} ve altı rolleri yönetebilir.`;
  }
  return `Seviye ${lv} — Kendi ekibindeki ${maxSub} ve altı rolleri yönetebilir.`;
}

export default function CompanySettingsPage() {
  const { isPatron, refreshMe } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get('tab') || 'sector';
  const [activeTab, setActiveTab] = useState(urlTab);

  const [presets, setPresets] = useState([]);
  const [settings, setSettings] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Sector form
  const [orgName, setOrgName] = useState('');
  const [selectedType, setSelectedType] = useState('general_custom');
  const [applyMissing, setApplyMissing] = useState(true);
  const [savingSector, setSavingSector] = useState(false);

  // Dept form
  const [deptForm, setDeptForm] = useState({ id: null, name: '', parentDepartmentId: '', color: '#0078D4' });
  const [deptOpen, setDeptOpen] = useState(false);

  // Role form
  const [roleForm, setRoleForm] = useState({
    id: null,
    name: '',
    code: '',
    hierarchyLevel: 30,
    scopeType: 'TEAM',
    color: '#0078D4',
  });
  const [roleOpen, setRoleOpen] = useState(false);

  const switchTab = (tab) => {
    setActiveTab(tab);
    setSearchParams({ tab }, { replace: true });
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [p, s, d, r] = await Promise.all([
        orgPresetsApi.getAll(),
        orgSettingsApi.get(),
        departmentsApi.getAll({ includeInactive: true }),
        rolesApi.getAll(),
      ]);
      const presetList = Array.isArray(p?.presets) ? p.presets : Array.isArray(p) ? p : [];
      setPresets(presetList);
      setSettings(s);
      setOrgName(s?.name || '');
      setSelectedType(s?.companyType || 'general_custom');
      setDepartments(Array.isArray(d) ? d : []);
      setRoles(Array.isArray(r) ? r : []);
      setError(null);
    } catch (err) {
      setError(err?.message || 'Şirket ayarları yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    setActiveTab(urlTab);
  }, [urlTab]);

  useEffect(() => {
    if (!deptOpen && !roleOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setDeptOpen(false);
        setRoleOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deptOpen, roleOpen]);

  const activePreset = useMemo(
    () => presets.find((p) => p.key === selectedType) || null,
    [presets, selectedType]
  );

  const handleSaveSector = async (e) => {
    e.preventDefault();
    setSavingSector(true);
    try {
      await orgSettingsApi.update({
        name: orgName.trim(),
        companyType: selectedType,
        applyMissingPresets: applyMissing,
      });
      await Promise.all([loadAll(), refreshMe()]);
      toast.success('Şirket ayarları güncellendi.');
    } catch (err) {
      toast.error(err?.message || 'Ayarlar kaydedilemedi.');
    } finally {
      setSavingSector(false);
    }
  };

  const openNewDept = () => {
    setDeptForm({ id: null, name: '', parentDepartmentId: '', color: '#0078D4' });
    setDeptOpen(true);
  };

  const openEditDept = (d) => {
    setDeptForm({
      id: d.id,
      name: d.name || '',
      parentDepartmentId: d.parentDepartmentId ? String(d.parentDepartmentId) : '',
      color: d.color || '#0078D4',
    });
    setDeptOpen(true);
  };

  const handleSaveDept = async (e) => {
    e.preventDefault();
    if (!deptForm.name.trim()) return;
    try {
      const payload = {
        name: deptForm.name.trim(),
        parentDepartmentId: deptForm.parentDepartmentId ? Number(deptForm.parentDepartmentId) : null,
        color: deptForm.color,
      };
      if (deptForm.id) {
        await departmentsApi.update(deptForm.id, payload);
        toast.success('Departman güncellendi.');
      } else {
        await departmentsApi.create(payload);
        toast.success('Departman oluşturuldu.');
      }
      setDeptOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err?.message || 'Departman kaydedilemedi.');
    }
  };

  const handleArchiveDept = async (d) => {
    try {
      await departmentsApi.archive(d.id);
      toast.success(`"${d.name}" arşivlendi.`);
      await loadAll();
    } catch (err) {
      toast.error(err?.message || 'Departman arşivlenemedi.');
    }
  };

  const openNewRole = () => {
    setRoleForm({ id: null, name: '', code: '', hierarchyLevel: 30, scopeType: 'TEAM', color: '#0078D4' });
    setRoleOpen(true);
  };

  const openEditRole = (r) => {
    setRoleForm({
      id: r.id,
      name: r.name || '',
      code: r.code || '',
      hierarchyLevel: Number(r.hierarchyLevel ?? 25),
      scopeType: r.scopeType || 'TEAM',
      color: r.color || '#0078D4',
    });
    setRoleOpen(true);
  };

  const handleSaveRole = async (e) => {
    e.preventDefault();
    if (!roleForm.name.trim()) return;
    try {
      const payload = {
        name: roleForm.name.trim(),
        code: roleForm.code.trim() || undefined,
        hierarchyLevel: Math.max(1, Math.min(99, Number(roleForm.hierarchyLevel) || 1)),
        scopeType: roleForm.scopeType,
        color: roleForm.color,
      };
      if (roleForm.id) {
        await rolesApi.update(roleForm.id, payload);
        toast.success('Rol güncellendi.');
      } else {
        await rolesApi.create(payload);
        toast.success('Rol oluşturuldu.');
      }
      setRoleOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err?.message || 'Rol kaydedilemedi.');
    }
  };

  const handleDeleteRole = async (r) => {
    try {
      await rolesApi.remove(r.id);
      toast.success(`"${r.name}" rolü silindi.`);
      await loadAll();
    } catch (err) {
      toast.error(err?.message || 'Rol silinemedi.');
    }
  };

  if (!isPatron) {
    return (
      <div className="cset-denied">
        <IconShield width={28} height={28} />
        <h2>Yetkisiz Erişim</h2>
        <p>Şirket ayarlarına yalnızca Patron (Lv 100) rolü erişebilir.</p>
      </div>
    );
  }

  return (
    <div className="cset-page">
      <div className="cset-header">
        <div>
          <h1>Şirket Ayarları</h1>
          <p className="cset-subtitle">Sektör şablonu, departman ağacı ve sayısal rol hiyerarşisini yönetin.</p>
        </div>
      </div>

      <div className="cset-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sector'}
          className={`cset-tab ${activeTab === 'sector' ? 'active' : ''}`}
          onClick={() => switchTab('sector')}
        >
          <IconSliders width={15} height={15} />
          <span>Sektör & Genel</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'departments'}
          className={`cset-tab ${activeTab === 'departments' ? 'active' : ''}`}
          onClick={() => switchTab('departments')}
        >
          <IconBuilding width={15} height={15} />
          <span>Departmanlar</span>
          <span className="cset-tab-count tabular-nums">{departments.filter((d) => d.isActive !== false).length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'roles'}
          className={`cset-tab ${activeTab === 'roles' ? 'active' : ''}`}
          onClick={() => switchTab('roles')}
        >
          <IconShield width={15} height={15} />
          <span>Roller & Hiyerarşi</span>
          <span className="cset-tab-count tabular-nums">{roles.length}</span>
        </button>
      </div>

      {error && (
        <div className="cset-error">
          <IconAlert width={16} height={16} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="cset-card">Yükleniyor...</div>
      ) : (
        <>
          {activeTab === 'sector' && (
            <form className="cset-card cset-form" onSubmit={handleSaveSector}>
              <div className="cset-field">
                <label htmlFor="cset-org-name">Şirket / Organizasyon Adı</label>
                <input
                  id="cset-org-name"
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  required
                />
              </div>

              <div className="cset-field">
                <label>Şirket Türü / Sektör</label>
                <div className="cset-preset-grid">
                  {presets.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      className={`cset-preset-card ${selectedType === p.key ? 'active' : ''}`}
                      onClick={() => setSelectedType(p.key)}
                    >
                      <span className="cset-preset-title">{p.label}</span>
                      <span className="cset-preset-desc">{p.description}</span>
                    </button>
                  ))}
                </div>
              </div>

              {activePreset && (
                <div className="cset-preview-box">
                  <strong>{activePreset.label}</strong> için mevcut olmayan varsayılan departman ve roller güvenli şekilde eklenir; mevcut kayıtlarınız silinmez.
                </div>
              )}

              <label className="cset-check-row">
                <input
                  type="checkbox"
                  checked={applyMissing}
                  onChange={(e) => setApplyMissing(e.target.checked)}
                />
                <span>Eksik sektör departman ve rol şablonlarını ekle (mevcut veriler korunur)</span>
              </label>

              <div className="cset-actions">
                <button type="submit" className="btn-primary" disabled={savingSector}>
                  <IconCheck width={15} height={15} />
                  <span>{savingSector ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}</span>
                </button>
              </div>
            </form>
          )}

          {activeTab === 'departments' && (
            <div className="cset-card">
              <div className="cset-card-head">
                <h2>Departman Ağacı</h2>
                <button type="button" className="btn-primary" onClick={openNewDept}>
                  <IconPlus width={15} height={15} />
                  <span>Departman Ekle</span>
                </button>
              </div>

              <div className="cset-table-wrap">
                <table className="cset-table">
                  <thead>
                    <tr>
                      <th>Departman</th>
                      <th>Üst Departman</th>
                      <th>Durum</th>
                      <th style={{ width: 96, textAlign: 'right' }}>İşlem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {departments.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <span className="cset-name-cell">
                            <span className="dept-chip-dot" style={{ background: d.color || '#0078D4' }} />
                            <span>{d.name}</span>
                          </span>
                        </td>
                        <td>{d.parentName || '—'}</td>
                        <td>
                          <span className={`dept-chip ${d.isActive === false ? 'inactive' : ''}`}>
                            {d.isActive === false ? 'Arşiv' : 'Aktif'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="cset-row-actions">
                            <button type="button" className="icon-btn" onClick={() => openEditDept(d)} title="Düzenle">
                              <IconEdit width={15} height={15} />
                            </button>
                            {d.isActive !== false && (
                              <button type="button" className="icon-btn icon-btn--danger" onClick={() => handleArchiveDept(d)} title="Arşivle">
                                <IconTrash width={15} height={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'roles' && (
            <div className="cset-card">
              <div className="cset-card-head">
                <h2>Roller & Sayısal Hiyerarşi</h2>
                <button type="button" className="btn-primary" onClick={openNewRole}>
                  <IconPlus width={15} height={15} />
                  <span>Rol Ekle</span>
                </button>
              </div>

              <div className="cset-table-wrap">
                <table className="cset-table">
                  <thead>
                    <tr>
                      <th>Rol Adı</th>
                      <th>Seviye</th>
                      <th>Yetki Kapsamı</th>
                      <th>Açıklama</th>
                      <th style={{ width: 96, textAlign: 'right' }}>İşlem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roles.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span className="cset-name-cell">
                            {r.isPatron ? (
                              <IconCrown width={14} height={14} style={{ color: '#D97706' }} />
                            ) : (
                              <span className="dept-chip-dot" style={{ background: r.color || '#0078D4' }} />
                            )}
                            <span>{r.name}</span>
                          </span>
                        </td>
                        <td>
                          <span className="role-level-chip tabular-nums">Lv {r.hierarchyLevel}</span>
                        </td>
                        <td><span className="dept-chip">{r.scopeType}</span></td>
                        <td className="cset-muted">{buildScopePreview(r.hierarchyLevel, r.scopeType)}</td>
                        <td style={{ textAlign: 'right' }}>
                          {!r.isPatron && (
                            <div className="cset-row-actions">
                              <button type="button" className="icon-btn" onClick={() => openEditRole(r)} title="Düzenle">
                                <IconEdit width={15} height={15} />
                              </button>
                              <button type="button" className="icon-btn icon-btn--danger" onClick={() => handleDeleteRole(r)} title="Sil">
                                <IconTrash width={15} height={15} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Dept Modal */}
      {deptOpen && (
        <div className="cset-modal-backdrop" onClick={() => setDeptOpen(false)}>
          <form className="cset-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSaveDept}>
            <div className="cset-modal-head">
              <h3>{deptForm.id ? 'Departman Düzenle' : 'Yeni Departman'}</h3>
              <button type="button" className="icon-btn" onClick={() => setDeptOpen(false)}><IconClose width={16} height={16} /></button>
            </div>
            <div className="cset-field">
              <label>Departman Adı</label>
              <input type="text" value={deptForm.name} onChange={(e) => setDeptForm((p) => ({ ...p, name: e.target.value }))} required />
            </div>
            <div className="cset-field">
              <label>Üst Departman (Opsiyonel)</label>
              <select
                value={deptForm.parentDepartmentId}
                onChange={(e) => setDeptForm((p) => ({ ...p, parentDepartmentId: e.target.value }))}
              >
                <option value="">Ana Departman (Üst Yok)</option>
                {departments
                  .filter((d) => d.isActive !== false && d.id !== deptForm.id)
                  .map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
              </select>
            </div>
            <div className="cset-field">
              <label>Renk</label>
              <input type="color" value={deptForm.color} onChange={(e) => setDeptForm((p) => ({ ...p, color: e.target.value }))} />
            </div>
            <div className="cset-modal-foot">
              <button type="button" className="btn-secondary" onClick={() => setDeptOpen(false)}>İptal</button>
              <button type="submit" className="btn-primary">Kaydet</button>
            </div>
          </form>
        </div>
      )}

      {/* Role Modal */}
      {roleOpen && (
        <div className="cset-modal-backdrop" onClick={() => setRoleOpen(false)}>
          <form className="cset-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSaveRole}>
            <div className="cset-modal-head">
              <h3>{roleForm.id ? 'Rol Düzenle' : 'Yeni Rol'}</h3>
              <button type="button" className="icon-btn" onClick={() => setRoleOpen(false)}><IconClose width={16} height={16} /></button>
            </div>
            <div className="cset-field">
              <label>Rol Adı</label>
              <input type="text" value={roleForm.name} onChange={(e) => setRoleForm((p) => ({ ...p, name: e.target.value }))} required />
            </div>
            <div className="cset-field-row">
              <div className="cset-field">
                <label>Hiyerarşi Seviyesi (1–99)</label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={roleForm.hierarchyLevel}
                  onChange={(e) => setRoleForm((p) => ({ ...p, hierarchyLevel: e.target.value }))}
                  required
                />
              </div>
              <div className="cset-field">
                <label>Renk</label>
                <input type="color" value={roleForm.color} onChange={(e) => setRoleForm((p) => ({ ...p, color: e.target.value }))} />
              </div>
            </div>
            <div className="cset-field">
              <label>Yetki Kapsamı</label>
              <select
                value={roleForm.scopeType}
                onChange={(e) => setRoleForm((p) => ({ ...p, scopeType: e.target.value }))}
              >
                {SCOPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div className="cset-preview-box">
              {buildScopePreview(roleForm.hierarchyLevel, roleForm.scopeType)}
            </div>
            <div className="cset-modal-foot">
              <button type="button" className="btn-secondary" onClick={() => setRoleOpen(false)}>İptal</button>
              <button type="submit" className="btn-primary">Kaydet</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
