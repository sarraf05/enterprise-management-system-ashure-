import React, { useState } from 'react';
import { IconClock } from './Icons';
import './TransparencyCharts.css';

const STATUS_META = [
  { key: 'New', label: 'New', color: '#64748B' },
  { key: 'Undone', label: 'Undone', color: '#F59E0B' },
  { key: 'Testing', label: 'Testing', color: '#0078D4' },
  { key: 'Blocked', label: 'Blocked', color: '#EF4444' },
  { key: 'Closed', label: 'Closed', color: '#10B981' },
];

function truncateLabel(name, maxLen = 11) {
  const clean = String(name || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function getNiceMax(maxVal) {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return 5;
  if (maxVal <= 5) return 5;
  if (maxVal <= 10) return Math.ceil(maxVal / 2) * 2;
  return Math.ceil(maxVal / 5) * 5;
}

export function MiniProgressRing({
  percent = null,
  statusLabel = 'İlerliyor',
  size = 52,
  strokeWidth = 5,
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = percent === null || percent === undefined ? 0 : Math.max(0, Math.min(100, Number(percent)));
  const dashOffset = circumference - (clamped / 100) * circumference;

  let color = '#0078D4';
  if (statusLabel === 'Atanmış İş Yok' || percent === null) color = '#CBD5E1';
  else if (statusLabel === 'Tamamlandı' || clamped >= 100) color = '#10B981';
  else if (statusLabel === 'Dikkat') color = '#EF4444';
  else if (statusLabel === 'İlerliyor') color = '#F59E0B';
  else if (statusLabel === 'Hedefte') color = '#10B981';

  return (
    <div
      className="tc-mini-ring"
      style={{ width: size, height: size }}
      aria-label={percent === null ? 'Atanmış iş yok' : `Tamamlanma oranı yüzde ${clamped}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth={strokeWidth}
        />
        {percent !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="tc-mini-ring-arc"
          />
        )}
      </svg>
      <span className="tc-mini-ring-label" style={{ color: percent === null ? '#64748B' : '#0F172A' }}>
        {percent === null ? '—' : `%${clamped}`}
      </span>
    </div>
  );
}

export function MemberPointsBarChart({ members = [], onSelectMember }) {
  const [hovered, setHovered] = useState(null);
  const safeMembers = Array.isArray(members) ? members : [];

  if (safeMembers.length === 0) {
    return (
      <div className="tc-empty">
        <p>Karşılaştırılacak ekip üyesi bulunmamaktadır.</p>
      </div>
    );
  }

  const maxDataVal = safeMembers.reduce(
    (max, m) => Math.max(max, Number(m?.assignedPoints ?? 0), Number(m?.completedPoints ?? 0)),
    0
  );

  if (maxDataVal === 0) {
    return (
      <div className="tc-empty">
        <p>Bu dönemde ekip üyelerine atanmış puanlı iş öğesi bulunmamaktadır.</p>
      </div>
    );
  }

  const displayed = safeMembers.slice(0, 8);
  const chartW = Math.max(420, displayed.length * 76);
  const chartH = 228;
  const pad = { top: 18, right: 16, bottom: 42, left: 36 };
  const plotW = chartW - pad.left - pad.right;
  const plotH = chartH - pad.top - pad.bottom;
  const yMax = getNiceMax(maxDataVal);
  const yTicks = [0, Math.round(yMax / 2), yMax];
  const groupW = plotW / displayed.length;
  const barW = Math.min(20, Math.max(10, Math.floor((groupW - 18) / 2)));

  return (
    <div className="tc-chart-wrap" onMouseLeave={() => setHovered(null)}>
      <div className="tc-bar-legend">
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#CBD5E1' }} />
          <span>Atanan Puan</span>
        </span>
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#0078D4' }} />
          <span>Tamamlanan</span>
        </span>
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#10B981' }} />
          <span>%100 Tamamlandı</span>
        </span>
      </div>

      <div className="tc-svg-scroll">
        <svg
          className="tc-svg"
          viewBox={`0 0 ${chartW} ${chartH}`}
          role="img"
          aria-label="Üye bazlı atanan ve tamamlanan puan karşılaştırması"
        >
          {yTicks.map((tick) => {
            const y = pad.top + plotH - (tick / yMax) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={chartW - pad.right}
                  y2={y}
                  stroke={tick === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={tick === 0 ? undefined : '4 4'}
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="tc-axis-text"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {displayed.map((m, idx) => {
            const assigned = Math.max(0, Number(m?.assignedPoints ?? 0));
            const completed = Math.max(0, Number(m?.completedPoints ?? 0));
            const rate =
              m?.completionRate !== null && m?.completionRate !== undefined
                ? Number(m.completionRate)
                : assigned > 0
                  ? Math.min(100, Math.round((completed / assigned) * 100))
                  : null;
            const centerX = pad.left + groupW * idx + groupW / 2;
            const assignedH = (assigned / yMax) * plotH;
            const completedH = (completed / yMax) * plotH;
            const completedColor = assigned > 0 && completed >= assigned ? '#10B981' : '#0078D4';
            const isActive = hovered?.id === (m.userId ?? m.id);
            const displayName = m.fullName || m.username || 'Üye';
            const shortName = truncateLabel(displayName.split(' ')[0] || displayName, 11);

            return (
              <g
                key={m.userId ?? m.id ?? idx}
                className="tc-bar-group"
                tabIndex={0}
                role="button"
                aria-label={`${displayName}: ${completed}/${assigned} puan`}
                onMouseEnter={() =>
                  setHovered({
                    id: m.userId ?? m.id,
                    name: displayName,
                    assigned,
                    completed,
                    rate,
                    pctX: ((centerX) / chartW) * 100,
                  })
                }
                onFocus={() =>
                  setHovered({
                    id: m.userId ?? m.id,
                    name: displayName,
                    assigned,
                    completed,
                    rate,
                    pctX: ((centerX) / chartW) * 100,
                  })
                }
                onClick={() => onSelectMember && onSelectMember(m.userId ?? m.id)}
              >
                <rect
                  x={pad.left + groupW * idx + 4}
                  y={pad.top}
                  width={Math.max(12, groupW - 8)}
                  height={plotH}
                  rx={8}
                  fill={isActive ? 'rgba(0, 120, 212, 0.06)' : 'transparent'}
                />
                <rect
                  x={centerX - barW - 2}
                  y={pad.top + plotH - assignedH}
                  width={barW}
                  height={Math.max(0, assignedH)}
                  rx={5}
                  fill="#CBD5E1"
                  className="tc-bar-rect"
                />
                <rect
                  x={centerX + 2}
                  y={pad.top + plotH - completedH}
                  width={barW}
                  height={Math.max(0, completedH)}
                  rx={5}
                  fill={completedColor}
                  className="tc-bar-rect"
                />
                <text
                  x={centerX}
                  y={chartH - 16}
                  textAnchor="middle"
                  className="tc-x-label"
                >
                  {shortName}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {hovered && (
        <div
          className="tc-tooltip"
          style={{
            left: `${Math.min(82, Math.max(18, hovered.pctX))}%`,
          }}
        >
          <strong>{hovered.name}</strong>
          <span>
            {hovered.completed} / {hovered.assigned} Puan{' '}
            {hovered.rate !== null ? `(%${hovered.rate})` : '(Atanmış İş Yok)'}
          </span>
        </div>
      )}
    </div>
  );
}

export function StatusDonutChart({ statusBreakdown = {}, activeFilter = null, onSelectStatus }) {
  const [hoveredKey, setHoveredKey] = useState(null);
  const safe = statusBreakdown && typeof statusBreakdown === 'object' ? statusBreakdown : {};
  const series = STATUS_META.map((meta) => ({
    ...meta,
    count: Math.max(0, Number(safe[meta.key] ?? 0)),
  }));
  const total = series.reduce((sum, s) => sum + s.count, 0);

  const size = 180;
  const strokeWidth = 24;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;
  const arcs = series
    .filter((s) => s.count > 0)
    .map((s) => {
      const ratio = total > 0 ? s.count / total : 0;
      const length = ratio * circumference;
      const offset = -cumulative * circumference;
      cumulative += ratio;
      return { ...s, length, offset, pct: Math.round(ratio * 100) };
    });

  const activeItem =
    series.find((s) => s.key === hoveredKey) ||
    series.find((s) => s.key === activeFilter) ||
    null;

  return (
    <div className="tc-donut-layout">
      <div className="tc-donut-wrap">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`Toplam ${total} kullanıcı hikayesi durum dağılımı`}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#F1F5F9"
            strokeWidth={strokeWidth}
          />
          {arcs.map((arc) => {
            const isDim = hoveredKey && hoveredKey !== arc.key;
            return (
              <circle
                key={arc.key}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={hoveredKey === arc.key ? strokeWidth + 4 : strokeWidth}
                strokeDasharray={`${arc.length} ${circumference}`}
                strokeDashoffset={arc.offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                className="tc-donut-arc"
                style={{ opacity: isDim ? 0.35 : 1 }}
                onMouseEnter={() => setHoveredKey(arc.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() => onSelectStatus && onSelectStatus(arc.key)}
              />
            );
          })}
        </svg>
        <div className="tc-donut-center">
          <strong>{activeItem ? activeItem.count : total}</strong>
          <span>{activeItem ? activeItem.label : 'User Story'}</span>
        </div>
      </div>

      <div className="tc-donut-legend">
        {series.map((item) => {
          const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
          const isSelected = activeFilter === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={`tc-donut-legend-row ${isSelected ? 'is-selected' : ''}`}
              onMouseEnter={() => setHoveredKey(item.key)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onSelectStatus && onSelectStatus(item.key)}
            >
              <span className="tc-legend-left">
                <span className="tc-legend-dot" style={{ backgroundColor: item.color }} />
                <span className="tc-legend-name">{item.label}</span>
              </span>
              <span className="tc-legend-val">
                <strong>{item.count}</strong>
                <small>%{pct}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ProgressTrendChart({ data = [], hasActivity = false }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const safeData = Array.isArray(data) ? data : [];

  if (safeData.length === 0 || !hasActivity) {
    return (
      <div className="tc-empty">
        <IconClock width={28} height={28} />
        <p>Bu dönem için günlük hareket kaydı oluşmamıştır</p>
      </div>
    );
  }

  const chartW = 480;
  const chartH = 228;
  const pad = { top: 20, right: 18, bottom: 38, left: 36 };
  const plotW = chartW - pad.left - pad.right;
  const plotH = chartH - pad.top - pad.bottom;

  const maxVal = safeData.reduce(
    (max, d) => Math.max(max, Number(d?.completedPoints ?? 0), Number(d?.targetPoints ?? 0)),
    0
  );
  const yMax = getNiceMax(maxVal);
  const yTicks = [0, Math.round(yMax / 2), yMax];

  const stepX = safeData.length > 1 ? plotW / (safeData.length - 1) : plotW;
  const points = safeData.map((d, i) => {
    const x = pad.left + (safeData.length > 1 ? i * stepX : plotW / 2);
    const val = Math.max(0, Number(d?.completedPoints ?? 0));
    const y = pad.top + plotH - (val / yMax) * plotH;
    const target = Math.max(0, Number(d?.targetPoints ?? 0));
    const targetY = pad.top + plotH - (target / yMax) * plotH;
    return { ...d, x, y, val, target, targetY };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;
  const targetVal = points[0]?.target ?? 0;
  const targetLineY = pad.top + plotH - (targetVal / yMax) * plotH;

  const showLabelEvery = safeData.length > 10 ? 2 : 1;
  const hoveredPoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div className="tc-chart-wrap" onMouseLeave={() => setHoveredIdx(null)}>
      <div className="tc-bar-legend">
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#0078D4' }} />
          <span>Günlük Tamamlanan</span>
        </span>
        {targetVal > 0 && (
          <span className="tc-legend-item">
            <span className="tc-legend-dash" />
            <span>Efektif Günlük Hedef ({targetVal} SP)</span>
          </span>
        )}
      </div>

      <div className="tc-svg-scroll">
        <svg
          className="tc-svg"
          viewBox={`0 0 ${chartW} ${chartH}`}
          role="img"
          aria-label="Günlük tamamlanan puan trend grafiği"
        >
          <defs>
            <linearGradient id="ashureTrendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0078D4" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0078D4" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {yTicks.map((tick) => {
            const y = pad.top + plotH - (tick / yMax) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={chartW - pad.right}
                  y2={y}
                  stroke={tick === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={tick === 0 ? undefined : '4 4'}
                />
                <text x={pad.left - 8} y={y + 4} textAnchor="end" className="tc-axis-text">
                  {tick}
                </text>
              </g>
            );
          })}

          {targetVal > 0 && (
            <line
              x1={pad.left}
              y1={targetLineY}
              x2={chartW - pad.right}
              y2={targetLineY}
              stroke="#10B981"
              strokeWidth={1.6}
              strokeDasharray="6 4"
            />
          )}

          <path d={areaPath} fill="url(#ashureTrendFill)" />
          <path d={linePath} fill="none" stroke="#0078D4" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />

          {points.map((p, idx) => {
            const isHover = hoveredIdx === idx;
            return (
              <g
                key={p.date || idx}
                onMouseEnter={() => setHoveredIdx(idx)}
                style={{ cursor: 'pointer' }}
              >
                <circle cx={p.x} cy={p.y} r={12} fill="transparent" />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isHover ? 5.5 : 3.5}
                  fill="#FFFFFF"
                  stroke="#0078D4"
                  strokeWidth={isHover ? 2.6 : 2}
                />
                {(idx % showLabelEvery === 0 || idx === points.length - 1) && (
                  <text x={p.x} y={chartH - 14} textAnchor="middle" className="tc-x-label">
                    {p.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {hoveredPoint && (
        <div
          className="tc-tooltip"
          style={{
            left: `${Math.min(82, Math.max(18, (hoveredPoint.x / chartW) * 100))}%`,
          }}
        >
          <strong>{hoveredPoint.label}</strong>
          <span>
            Tamamlanan: {hoveredPoint.val} SP
            {hoveredPoint.target > 0 ? ` · Hedef: ${hoveredPoint.target} SP` : ''}
          </span>
        </div>
      )}
    </div>
  );
}

export function OrgTeamsBarChart({ teams = [], onSelectTeam }) {
  const [hovered, setHovered] = useState(null);
  const safeTeams = Array.isArray(teams) ? teams : [];

  if (safeTeams.length === 0) {
    return (
      <div className="tc-empty">
        <p>Karşılaştırılacak ekip bulunmamaktadır.</p>
      </div>
    );
  }

  const maxDataVal = safeTeams.reduce(
    (max, t) =>
      Math.max(
        max,
        Number(t?.totalAssignedPoints ?? 0),
        Number(t?.totalCompletedPoints ?? 0)
      ),
    0
  );

  if (maxDataVal === 0) {
    return (
      <div className="tc-empty">
        <p>Seçili dönemde ekiplerde atanmış puanlı iş öğesi bulunmamaktadır.</p>
      </div>
    );
  }

  const chartW = Math.max(540, safeTeams.length * 104);
  const chartH = 264;
  const pad = { top: 22, right: 20, bottom: 52, left: 40 };
  const plotW = chartW - pad.left - pad.right;
  const plotH = chartH - pad.top - pad.bottom;
  const yMax = getNiceMax(maxDataVal);
  const yTicks = [0, Math.round(yMax / 2), yMax];
  const groupW = plotW / safeTeams.length;
  const barW = Math.min(24, Math.max(12, Math.floor((groupW - 22) / 2)));

  return (
    <div className="tc-chart-wrap" style={{ minHeight: '260px' }} onMouseLeave={() => setHovered(null)}>
      <div className="tc-bar-legend">
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#CBD5E1' }} />
          <span>Atanan Puan</span>
        </span>
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#0078D4' }} />
          <span>Tamamlanan Puan</span>
        </span>
        <span className="tc-legend-item">
          <span className="tc-legend-dot" style={{ backgroundColor: '#10B981' }} />
          <span>%100 Tamamlandı</span>
        </span>
      </div>

      <div className="tc-svg-scroll">
        <svg
          className="tc-svg"
          style={{ minHeight: '250px', maxHeight: '300px' }}
          viewBox={`0 0 ${chartW} ${chartH}`}
          role="img"
          aria-label="Şirket ekiplerinin atanan ve tamamlanan puan karşılaştırması"
        >
          {yTicks.map((tick) => {
            const y = pad.top + plotH - (tick / yMax) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={chartW - pad.right}
                  y2={y}
                  stroke={tick === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={tick === 0 ? undefined : '4 4'}
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="tc-axis-text"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {safeTeams.map((t, idx) => {
            const assigned = Math.max(0, Number(t?.totalAssignedPoints ?? 0));
            const completed = Math.max(0, Number(t?.totalCompletedPoints ?? 0));
            const rate =
              t?.completionRate !== null && t?.completionRate !== undefined
                ? Number(t.completionRate)
                : assigned > 0
                  ? Math.min(100, Math.round((completed / assigned) * 100))
                  : null;
            const centerX = pad.left + groupW * idx + groupW / 2;
            const assignedH = (assigned / yMax) * plotH;
            const completedH = (completed / yMax) * plotH;
            const completedColor = assigned > 0 && completed >= assigned ? '#10B981' : '#0078D4';
            const isActive = hovered?.teamId === t.teamId;
            const displayName = t.teamName || 'Ekip';
            const shortName = truncateLabel(displayName, 14);

            return (
              <g
                key={t.teamId ?? idx}
                className="tc-bar-group"
                tabIndex={0}
                role="button"
                aria-label={`${displayName}: ${completed}/${assigned} puan`}
                onMouseEnter={() =>
                  setHovered({
                    teamId: t.teamId,
                    name: displayName,
                    assigned,
                    completed,
                    rate,
                    pctX: (centerX / chartW) * 100,
                  })
                }
                onFocus={() =>
                  setHovered({
                    teamId: t.teamId,
                    name: displayName,
                    assigned,
                    completed,
                    rate,
                    pctX: (centerX / chartW) * 100,
                  })
                }
                onClick={() => onSelectTeam && onSelectTeam(t)}
              >
                <rect
                  x={pad.left + groupW * idx + 4}
                  y={pad.top}
                  width={Math.max(16, groupW - 8)}
                  height={plotH}
                  rx={8}
                  fill={isActive ? 'rgba(0, 120, 212, 0.06)' : 'transparent'}
                />
                <rect
                  x={centerX - barW - 2}
                  y={pad.top + plotH - assignedH}
                  width={barW}
                  height={Math.max(0, assignedH)}
                  rx={5}
                  fill="#CBD5E1"
                  className="tc-bar-rect"
                />
                <rect
                  x={centerX + 2}
                  y={pad.top + plotH - completedH}
                  width={barW}
                  height={Math.max(0, completedH)}
                  rx={5}
                  fill={completedColor}
                  className="tc-bar-rect"
                />
                <circle
                  cx={centerX}
                  cy={chartH - 30}
                  r={3.5}
                  fill={t.color || '#0078D4'}
                />
                <text
                  x={centerX}
                  y={chartH - 12}
                  textAnchor="middle"
                  className="tc-x-label"
                >
                  {shortName}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {hovered && (
        <div
          className="tc-tooltip"
          style={{
            left: `${Math.min(82, Math.max(18, hovered.pctX))}%`,
          }}
        >
          <strong>{hovered.name}</strong>
          <span>
            {hovered.completed} / {hovered.assigned} Puan{' '}
            {hovered.rate !== null ? `(%${hovered.rate})` : '(Atanmış İş Yok)'}
          </span>
        </div>
      )}
    </div>
  );
}
