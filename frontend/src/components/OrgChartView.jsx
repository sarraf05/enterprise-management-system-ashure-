import React, { useState, useEffect, useCallback } from 'react';
import { orgSettingsApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  IconBuilding,
  IconUsers,
  IconCrown,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconAlert,
} from '../components/Icons';
import './OrgChartView.css';

function countSubtreeUsers(node) {
  const direct = Array.isArray(node.members) ? node.members.length : 0;
  const kids = Array.isArray(node.children) ? node.children : [];
  return direct + kids.reduce((acc, k) => acc + countSubtreeUsers(k), 0);
}

function DeptNode({ node, depth = 0, onSelectDept, onSelectUser }) {
  const [expanded, setExpanded] = useState(depth < 2);
  const children = Array.isArray(node.children) ? node.children : [];
  const members = Array.isArray(node.members) ? node.members : [];
  const totalCount = countSubtreeUsers(node);

  return (
    <div className="orgc-node" style={{ marginLeft: depth > 0 ? 22 : 0 }}>
      <div className="orgc-node-card" onClick={() => onSelectDept(node)}>
        <button
          type="button"
          className="icon-btn orgc-expand-btn"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          aria-label={expanded ? 'Daralt' : 'Genişlet'}
        >
          {children.length > 0 || members.length > 0 ? (
            expanded ? <IconChevronDown width={15} height={15} /> : <IconChevronRight width={15} height={15} />
          ) : (
            <span style={{ width: 15, height: 15 }} />
          )}
        </button>

        <span className="orgc-dept-dot" style={{ background: node.color || '#0078D4' }} />
        <div className="orgc-node-info">
          <span className="orgc-node-title">{node.name}</span>
          {node.headName && <span className="orgc-node-sub">Sorumlu: {node.headName}</span>}
        </div>
        <span className="role-level-chip tabular-nums">{totalCount} kişi</span>
      </div>

      {expanded && (
        <div className="orgc-node-children">
          {members.length > 0 && (
            <div className="orgc-member-strip">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="orgc-member-pill"
                  onClick={() => onSelectUser(m)}
                >
                  <span className="orgc-member-name">{m.fullName || m.username}</span>
                  <span className="orgc-member-role tabular-nums">
                    {m.roleName || m.role} · Lv {m.hierarchyLevel ?? '-'}
                  </span>
                </button>
              ))}
            </div>
          )}
          {children.map((ch) => (
            <DeptNode key={ch.id} node={ch} depth={depth + 1} onSelectDept={onSelectDept} onSelectUser={onSelectUser} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function OrgChartView({ embedded = false }) {
  const { user } = useAuth();
  const [chart, setChart] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await orgSettingsApi.getChart();
      setChart(data);
      setError(null);
    } catch (err) {
      setError(err?.message || 'Organizasyon şeması yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!selected) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const executives = Array.isArray(chart?.executives) ? chart.executives : [];
  const tree = Array.isArray(chart?.departmentTree) ? chart.departmentTree : [];
  const unassigned = Array.isArray(chart?.unassignedUsers) ? chart.unassignedUsers : [];

  return (
    <div className={`orgc-wrap ${embedded ? 'embedded' : ''}`}>
      {!embedded && (
        <div className="orgc-header">
          <div>
            <h1>Organizasyon Şeması</h1>
            <p className="orgc-subtitle">
              {chart?.organization?.name || user?.organizationName} · {chart?.organization?.companyTypeLabel || ''}
            </p>
          </div>
          <span className="dept-chip tabular-nums">
            <IconUsers width={13} height={13} />
            <span>{chart?.stats?.totalUsers ?? executives.length + unassigned.length} aktif çalışan</span>
          </span>
        </div>
      )}

      {error && (
        <div className="orgc-error">
          <IconAlert width={16} height={16} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="orgc-empty">Şema yükleniyor...</div>
      ) : (
        <div className="orgc-canvas">
          {/* Executives (Level 75-100) */}
          {executives.length > 0 && (
            <section className="orgc-section">
              <div className="orgc-section-label">Üst Yönetim (Lv 75–100)</div>
              <div className="orgc-exec-grid">
                {executives.map((exec) => (
                  <button
                    key={exec.id}
                    type="button"
                    className={`orgc-exec-card ${exec.hierarchyLevel >= 100 ? 'patron' : ''}`}
                    onClick={() => setSelected({ kind: 'user', data: exec })}
                  >
                    <div className="orgc-exec-head">
                      <span className="orgc-exec-name">{exec.fullName || exec.username}</span>
                      {exec.hierarchyLevel >= 100 && <IconCrown width={14} height={14} style={{ color: '#D97706' }} />}
                    </div>
                    <span className="orgc-exec-role tabular-nums">
                      {exec.roleName || exec.role} · Lv {exec.hierarchyLevel ?? '-'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Department Hierarchy Tree */}
          <section className="orgc-section">
            <div className="orgc-section-label">
              <IconBuilding width={13} height={13} />
              <span>Departman Ağacı</span>
            </div>
            {tree.length === 0 ? (
              <div className="orgc-empty">Henüz departman tanımlanmamış.</div>
            ) : (
              <div className="orgc-tree">
                {tree.map((node) => (
                  <DeptNode
                    key={node.id}
                    node={node}
                    onSelectDept={(d) => setSelected({ kind: 'dept', data: d })}
                    onSelectUser={(u) => setSelected({ kind: 'user', data: u })}
                  />
                ))}
              </div>
            )}
          </section>

          {unassigned.length > 0 && (
            <section className="orgc-section">
              <div className="orgc-section-label">Departmansız Çalışanlar</div>
              <div className="orgc-member-strip">
                {unassigned.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className="orgc-member-pill"
                    onClick={() => setSelected({ kind: 'user', data: u })}
                  >
                    <span className="orgc-member-name">{u.fullName || u.username}</span>
                    <span className="orgc-member-role tabular-nums">
                      {u.roleName || u.role} · Lv {u.hierarchyLevel ?? '-'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Detail Side Card */}
      {selected && (
        <div className="orgc-drawer-backdrop" onClick={() => setSelected(null)}>
          <div className="orgc-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="orgc-drawer-head">
              <h3>{selected.kind === 'dept' ? selected.data.name : selected.data.fullName || selected.data.username}</h3>
              <button type="button" className="icon-btn" onClick={() => setSelected(null)} aria-label="Kapat">
                <IconClose width={16} height={16} />
              </button>
            </div>
            {selected.kind === 'dept' ? (
              <div className="orgc-drawer-body">
                <div className="orgc-drawer-row">
                  <span>Doğrudan Üye</span>
                  <strong className="tabular-nums">{selected.data.members?.length || 0}</strong>
                </div>
                <div className="orgc-drawer-row">
                  <span>Alt Departman</span>
                  <strong className="tabular-nums">{selected.data.children?.length || 0}</strong>
                </div>
                {selected.data.headName && (
                  <div className="orgc-drawer-row">
                    <span>Sorumlu</span>
                    <strong>{selected.data.headName}</strong>
                  </div>
                )}
              </div>
            ) : (
              <div className="orgc-drawer-body">
                <div className="orgc-drawer-row">
                  <span>Kullanıcı Adı</span>
                  <strong>@{selected.data.username}</strong>
                </div>
                <div className="orgc-drawer-row">
                  <span>Rol / Seviye</span>
                  <strong className="tabular-nums">{selected.data.roleName || selected.data.role} · Lv {selected.data.hierarchyLevel ?? '-'}</strong>
                </div>
                {selected.data.scopeType && (
                  <div className="orgc-drawer-row">
                    <span>Yetki Kapsamı</span>
                    <strong>{selected.data.scopeType}</strong>
                  </div>
                )}
                {selected.data.teamName && (
                  <div className="orgc-drawer-row">
                    <span>Ana Ekip</span>
                    <strong>{selected.data.teamName}</strong>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
