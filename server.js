// ====================================================================
// ASHURE Unified Server (API + Static React SPA on port 3000)
// Multi-Tenant SaaS Architecture:
//   - Organizations (Tenant isolation via OrganizationId on every table & query)
//   - Open Company/Patron Registration: POST /api/auth/register-company
//   - Invite/Admin-Controlled Employee Accounts (Patron / Leader only)
//   - HS256 JWT (with orgId claim) + Rotating HttpOnly Refresh Cookies
//   - Hierarchical RBAC (Patron > Leader > Member) + Granular UserPermissions
//   - Brute-Force Rate Limiting, Account Lockout, Strict CORS, AuditLogs
//   - Cloud DB readiness via DATABASE_URL / ConnectionStrings__DefaultConnection
// ====================================================================

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DB_DIR = path.resolve(__dirname, 'database');
const DEFAULT_DB_PATH = path.join(DB_DIR, 'azure_clone.db');

function resolveSqlitePath() {
  const connEnv =
    process.env.ConnectionStrings__DefaultConnection ||
    process.env.DATABASE_URL ||
    '';
  if (connEnv) {
    const trimmed = connEnv.trim();
    const dsMatch = trimmed.match(/Data\s+Source\s*=\s*([^;]+)/i);
    if (dsMatch && dsMatch[1]) {
      const candidate = dsMatch[1].trim();
      if (path.isAbsolute(candidate)) return candidate;
      return path.resolve(__dirname, candidate.startsWith('..') ? candidate.replace(/^\.\.\//, '') : candidate);
    }
    if (trimmed.startsWith('file:')) {
      const fileCandidate = trimmed.replace(/^file:/, '');
      return path.isAbsolute(fileCandidate) ? fileCandidate : path.resolve(__dirname, fileCandidate);
    }
    if (/\.db$/i.test(trimmed) || /\.sqlite$/i.test(trimmed)) {
      return path.isAbsolute(trimmed) ? trimmed : path.resolve(__dirname, trimmed);
    }
  }
  return DEFAULT_DB_PATH;
}

const DB_PATH = resolveSqlitePath();
const SCHEMA_PATH = path.join(DB_DIR, 'schema.sql');
const SEED_PATH = path.join(DB_DIR, 'seed.sql');
const DIST_DIR = path.resolve(__dirname, 'frontend', 'dist');

const VALID_TYPES = new Set(['Epic', 'Feature', 'UserStory', 'Task', 'Bug']);
const VALID_STATUSES = new Set(['New', 'Undone', 'Testing', 'Blocked', 'Closed']);
const VALID_PRIORITIES = new Set(['Critical', 'High', 'Medium', 'Low']);
const VALID_ROLES = new Set(['Patron', 'Leader', 'Member']);
const VALID_DEPENDENCY_STATUSES = new Set(['Pending', 'InProgress', 'Resolved', 'Rejected']);
const DEFAULT_DAILY_POINT_LIMIT = 5;

const JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16
    ? process.env.JWT_SECRET
    : crypto.randomBytes(32).toString('hex');

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_DAYS = 7;
const REFRESH_COOKIE_NAME = 'ashure_refresh';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const IP_RATE_LIMIT_MAX = 15;
const IP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const REGISTER_RATE_LIMIT_MAX = 10;
const REGISTER_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const ALLOWED_ORIGINS_FROM_ENV = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

const loginAttemptsByIp = new Map();
const registerAttemptsByIp = new Map();

function tableExists(database, tableName) {
  const row = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return Boolean(row);
}

function ensureColumn(database, tableName, columnName, columnDefSql) {
  if (!tableExists(database, tableName)) return;
  const columns = database.prepare(`PRAGMA table_info("${tableName}")`).all();
  const exists = columns.some((c) => c.name === columnName);
  if (!exists) {
    database.exec(`ALTER TABLE "${tableName}" ADD COLUMN "${columnName}" ${columnDefSql};`);
  }
}

function slugifyCompanyName(name) {
  const turkishMap = {
    ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', İ: 'i',
    ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
  };
  const replaced = String(name || '')
    .split('')
    .map((ch) => turkishMap[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return replaced || `org-${crypto.randomBytes(3).toString('hex')}`;
}

function generateUniqueOrgSlug(database, companyName) {
  const base = slugifyCompanyName(companyName);
  let candidate = base;
  let counter = 1;
  while (database.prepare('SELECT Id FROM Organizations WHERE Slug = ?').get(candidate)) {
    counter += 1;
    candidate = `${base}-${counter}`;
    if (counter > 50) {
      candidate = `${base}-${crypto.randomBytes(3).toString('hex')}`;
      break;
    }
  }
  return candidate;
}

// ====================================================================
// CRYPTOGRAPHIC HELPERS (scrypt + timingSafeEqual + HS256 JWT)
// ====================================================================

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) {
    const dummySalt = '00000000000000000000000000000000';
    crypto.scryptSync(String(password || ''), dummySalt, 64);
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derivedBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, storedBuf);
}

function validatePasswordPolicy(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Şifre en az 8 karakter olmalıdır.';
  }
  if (password.length > 128) {
    return 'Şifre en fazla 128 karakter olabilir.';
  }
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(password) || !/\d/.test(password)) {
    return 'Şifre en az bir harf ve bir rakam içermelidir.';
  }
  return null;
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input) {
  let str = String(input).replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return Buffer.from(str, 'base64').toString('utf-8');
}

function signAccessToken(user) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: String(user.id),
      orgId: Number(user.organizationId),
      username: user.username,
      role: user.role,
      teamId: user.teamId,
      mcp: Boolean(user.mustChangePassword),
      iat: nowSec,
      exp: nowSec + ACCESS_TOKEN_TTL_SECONDS,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(signingInput)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `${signingInput}.${signature}`;
}

function verifyAccessToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(signingInput)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

  const sigBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64));
    if (header.alg !== 'HS256') return null;
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || nowSec >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateRefreshToken() {
  return crypto.randomBytes(48).toString('hex');
}

// ====================================================================
// DATABASE INITIALIZATION & SAFE MULTI-TENANT MIGRATION
// ====================================================================

function initDatabase() {
  const dbParentDir = path.dirname(DB_PATH);
  if (!fs.existsSync(dbParentDir)) {
    fs.mkdirSync(dbParentDir, { recursive: true });
  }

  const database = new DatabaseSync(DB_PATH);
  database.exec('PRAGMA foreign_keys = ON;');

  // 1. Ensure Organizations table exists BEFORE running indexes on existing tables
  database.exec(`
    CREATE TABLE IF NOT EXISTS "Organizations" (
      "Id" INTEGER NOT NULL CONSTRAINT "PK_Organizations" PRIMARY KEY AUTOINCREMENT,
      "Name" TEXT NOT NULL,
      "Slug" TEXT NOT NULL UNIQUE,
      "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
    );
  `);

  // 2. Safely migrate pre-existing single-tenant tables BEFORE schema.sql creates indexes
  ensureColumn(database, 'Sprints', 'IsClosed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(database, 'Sprints', 'ClosedAt', 'TEXT NULL');
  ensureColumn(database, 'WorkItems', 'StoryPoints', 'INTEGER NULL');
  ensureColumn(database, 'WorkItems', 'EstimatedHours', 'REAL NULL');
  ensureColumn(database, 'WorkItems', 'Priority', "TEXT NOT NULL DEFAULT 'Medium'");
  ensureColumn(database, 'WorkItems', 'AssigneeUserId', 'INTEGER NULL');
  ensureColumn(database, 'Users', 'DailyLimit', 'INTEGER NOT NULL DEFAULT 5');

  ensureColumn(database, 'Teams', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'Sprints', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'WorkItems', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'Users', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'AuditLogs', 'OrganizationId', 'INTEGER NULL');
  ensureColumn(database, 'AuditLogs', 'TeamId', 'INTEGER NULL');
  ensureColumn(database, 'Notifications', 'WindowKey', 'TEXT NULL');

  // 3. Ensure default organization exists if legacy rows exist
  const orgCount = database.prepare('SELECT COUNT(*) AS count FROM Organizations').get();
  const hasLegacyTeams = tableExists(database, 'Teams')
    && database.prepare('SELECT COUNT(*) AS count FROM Teams').get().count > 0;
  if ((!orgCount || orgCount.count === 0) && hasLegacyTeams) {
    database.prepare(`
      INSERT INTO Organizations (Id, Name, Slug, CreatedAt)
      VALUES (1, 'Varsayılan Organizasyon', 'varsayilan-organizasyon', datetime('now'))
    `).run();
  }

  // 4. Now safely execute full schema.sql (tables + OrganizationId indexes)
  if (fs.existsSync(SCHEMA_PATH)) {
    database.exec(fs.readFileSync(SCHEMA_PATH, 'utf-8'));
  }

  // 5. Backfill any null/0 OrganizationId values on existing records if an org exists
  const firstOrg = database.prepare('SELECT Id FROM Organizations ORDER BY Id ASC LIMIT 1').get();
  if (firstOrg) {
    const defaultOrgId = Number(firstOrg.Id);
    database.prepare('UPDATE Teams SET OrganizationId = ? WHERE OrganizationId IS NULL OR OrganizationId = 0').run(defaultOrgId);
    database.prepare('UPDATE Sprints SET OrganizationId = ? WHERE OrganizationId IS NULL OR OrganizationId = 0').run(defaultOrgId);
    database.prepare('UPDATE WorkItems SET OrganizationId = ? WHERE OrganizationId IS NULL OR OrganizationId = 0').run(defaultOrgId);
    database.prepare('UPDATE Users SET OrganizationId = ? WHERE OrganizationId IS NULL OR OrganizationId = 0').run(defaultOrgId);
  }

  // 6. Seed sample data on completely fresh empty DB only
  const teamCount = database.prepare('SELECT COUNT(*) AS count FROM Teams').get();
  if (!teamCount || teamCount.count === 0) {
    const orgCountAfter = database.prepare('SELECT COUNT(*) AS count FROM Organizations').get();
    if (!orgCountAfter || orgCountAfter.count === 0) {
      database.prepare(`
        INSERT INTO Organizations (Id, Name, Slug, CreatedAt)
        VALUES (1, 'Varsayılan Organizasyon', 'varsayilan-organizasyon', datetime('now'))
      `).run();
    }
    if (fs.existsSync(SEED_PATH)) {
      database.exec(fs.readFileSync(SEED_PATH, 'utf-8'));
    }
  }

  return database;
}

const db = initDatabase();

// ====================================================================
// HTTP, CORS, COOKIE, RATE LIMIT & AUDIT HELPERS
// ====================================================================

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function isHttpsRequest(req) {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean(req.socket && req.socket.encrypted);
}

function getAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return null;
  if (DEFAULT_ALLOWED_ORIGINS.has(origin) || ALLOWED_ORIGINS_FROM_ENV.has(origin)) {
    return origin;
  }
  try {
    const originUrl = new URL(origin);
    const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (reqHost && originUrl.host.toLowerCase() === reqHost) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function buildCorsHeaders(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Vary': 'Origin',
  };
  const allowedOrigin = getAllowedOrigin(req);
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Requested-With';
  }
  return headers;
}

function sendJson(req, res, statusCode, data, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...buildCorsHeaders(req),
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header || typeof header !== 'string') return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function buildRefreshCookie(req, tokenValue, maxAgeSeconds) {
  const secure = isHttpsRequest(req);
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(tokenValue)}`,
    'HttpOnly',
    'Path=/api/auth',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function checkCsrfGuard(req) {
  const origin = req.headers.origin;
  if (origin) {
    return Boolean(getAllowedOrigin(req));
  }
  return true;
}

function isSlidingWindowLimited(map, key, maxCount, windowMs) {
  const now = Date.now();
  const entries = (map.get(key) || []).filter((ts) => now - ts < windowMs);
  map.set(key, entries);
  return entries.length >= maxCount;
}

function recordSlidingWindowHit(map, key, windowMs) {
  const now = Date.now();
  const entries = (map.get(key) || []).filter((ts) => now - ts < windowMs);
  entries.push(now);
  map.set(key, entries);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    const MAX_BYTES = 1024 * 1024;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BYTES) {
        reject(Object.assign(new Error('İstek gövdesi çok büyük.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Geçersiz JSON nesnesi.'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Geçersiz JSON formatı.'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

function writeAuditLog({
  organizationId = null,
  userId = null,
  teamId = null,
  action,
  targetType = null,
  targetId = null,
  details = null,
  ipAddress = null,
}) {
  try {
    db.prepare(`
      INSERT INTO AuditLogs (OrganizationId, UserId, TeamId, Action, TargetType, TargetId, Details, IpAddress, CreatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(
      organizationId,
      userId,
      teamId,
      String(action),
      targetType ? String(targetType) : null,
      targetId !== null && targetId !== undefined ? String(targetId) : null,
      details ? String(details).slice(0, 500) : null,
      ipAddress ? String(ipAddress).slice(0, 64) : null
    );
  } catch (err) {
    console.error('[AuditLog Error]:', err.message);
  }
}

// ====================================================================
// NORMALIZERS & MULTI-TENANT AUTH/PERMISSION HELPERS
// ====================================================================

function defaultPermissionsForRole(role) {
  if (role === 'Patron' || role === 'Leader') {
    return {
      canCreateEpic: true,
      canCreateFeature: true,
      canCreateUserStory: true,
      canCreateSprint: true,
      canManageDependencies: true,
    };
  }
  return {
    canCreateEpic: false,
    canCreateFeature: false,
    canCreateUserStory: false,
    canCreateSprint: false,
    canManageDependencies: false,
  };
}

function getUserPermissionsRow(userId, role) {
  if (role === 'Patron' || role === 'Leader') {
    return defaultPermissionsForRole(role);
  }
  const perm = db.prepare('SELECT * FROM UserPermissions WHERE UserId = ?').get(userId);
  if (!perm) {
    return defaultPermissionsForRole('Member');
  }
  return {
    canCreateEpic: Boolean(perm.CanCreateEpic),
    canCreateFeature: Boolean(perm.CanCreateFeature),
    canCreateUserStory: Boolean(perm.CanCreateUserStory),
    canCreateSprint: Boolean(perm.CanCreateSprint),
    canManageDependencies: Boolean(perm.CanManageDependencies),
  };
}

function normalizeUser(row) {
  if (!row) return null;
  const orgRow = db.prepare('SELECT Id, Name, Slug FROM Organizations WHERE Id = ?').get(row.OrganizationId);
  const teamRow = row.TeamId
    ? db.prepare('SELECT Name, IconColor FROM Teams WHERE Id = ? AND OrganizationId = ?').get(row.TeamId, row.OrganizationId)
    : null;
  return {
    id: row.Id,
    organizationId: Number(row.OrganizationId),
    organizationName: orgRow ? orgRow.Name : '',
    organizationSlug: orgRow ? orgRow.Slug : '',
    teamId: row.TeamId ?? null,
    teamName: teamRow ? teamRow.Name : null,
    teamIconColor: teamRow ? teamRow.IconColor : null,
    username: row.Username,
    email: row.Email,
    fullName: row.FullName,
    role: row.Role,
    isActive: Boolean(row.IsActive),
    mustChangePassword: Boolean(row.MustChangePassword),
    failedLoginAttempts: Number(row.FailedLoginAttempts || 0),
    lockoutEnd: row.LockoutEnd || null,
    dailyLimit: Number(row.DailyLimit || DEFAULT_DAILY_POINT_LIMIT),
    createdAt: row.CreatedAt,
    permissions: getUserPermissionsRow(row.Id, row.Role),
  };
}

function normalizeAuditLog(row) {
  if (!row) return null;
  return {
    id: row.Id,
    organizationId: row.OrganizationId ?? null,
    userId: row.UserId ?? null,
    userName: row.UserFullName || row.UserUsername || 'Sistem',
    userRole: row.UserRole || null,
    teamId: row.TeamId ?? null,
    action: row.Action,
    targetType: row.TargetType || null,
    targetId: row.TargetId || null,
    details: row.Details || '',
    ipAddress: row.IpAddress || null,
    createdAt: row.CreatedAt,
  };
}

function issueRefreshToken(userId) {
  const raw = generateRefreshToken();
  const tokenHash = hashToken(raw);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000).toISOString();
  db.prepare(`
    INSERT INTO RefreshTokens (UserId, TokenHash, ExpiresAt, RevokedAt, CreatedAt)
    VALUES (?, ?, ?, NULL, datetime('now'))
  `).run(userId, tokenHash, expiresAt);
  return { raw, expiresAt };
}

function revokeAllUserRefreshTokens(userId) {
  db.prepare(`
    UPDATE RefreshTokens
    SET RevokedAt = datetime('now')
    WHERE UserId = ? AND RevokedAt IS NULL
  `).run(userId);
}

function authenticateRequest(req, res, { allowMustChangePassword = false } = {}) {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    sendJson(req, res, 401, { message: 'Bu işlem için oturum açmanız gerekiyor.' });
    return null;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyAccessToken(token);
  if (!payload || !payload.sub || !payload.orgId) {
    sendJson(req, res, 401, { message: 'Oturum süresi doldu veya token geçersiz.' });
    return null;
  }
  const userId = parseInt(payload.sub, 10);
  const tokenOrgId = parseInt(payload.orgId, 10);
  if (!userId || !tokenOrgId) {
    sendJson(req, res, 401, { message: 'Geçersiz oturum kimliği.' });
    return null;
  }
  const userRow = db.prepare('SELECT * FROM Users WHERE Id = ?').get(userId);
  if (!userRow || !userRow.IsActive) {
    sendJson(req, res, 401, { message: 'Hesabınız pasif durumda veya bulunamadı.' });
    return null;
  }
  if (Number(userRow.OrganizationId) !== tokenOrgId) {
    sendJson(req, res, 401, { message: 'Organizasyon oturumu uyuşmuyor. Lütfen yeniden giriş yapın.' });
    return null;
  }
  const user = normalizeUser(userRow);
  if (!allowMustChangePassword && user.mustChangePassword) {
    sendJson(req, res, 403, {
      code: 'MUST_CHANGE_PASSWORD',
      message: 'Devam etmek için ilk giriş şifrenizi değiştirmeniz gerekiyor.',
    });
    return null;
  }
  return user;
}

function canAccessTeam(user, teamRow) {
  if (!teamRow) return false;
  if (Number(teamRow.OrganizationId) !== Number(user.organizationId)) return false;
  if (user.role === 'Patron') return true;
  return user.teamId !== null && Number(user.teamId) === Number(teamRow.Id);
}

function canPerformWorkItemTypeAction(user, type) {
  if (user.role === 'Patron' || user.role === 'Leader') return true;
  const p = user.permissions || {};
  if (type === 'Epic') return Boolean(p.canCreateEpic);
  if (type === 'Feature') return Boolean(p.canCreateFeature);
  if (type === 'UserStory') return Boolean(p.canCreateUserStory);
  return true;
}

function parseOptionalNonNegInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return { error: 'Story Points 0 veya pozitif bir tam sayı olmalıdır.' };
  return num;
}

function parseOptionalNonNegNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return { error: 'Tahmini saat 0 veya pozitif bir sayı olmalıdır.' };
  return Math.round(num * 100) / 100;
}

function normalizeTeam(row) {
  if (!row) return null;
  return {
    id: row.Id,
    organizationId: Number(row.OrganizationId),
    name: row.Name,
    description: row.Description || '',
    iconColor: row.IconColor || '#0078D4',
    createdAt: row.CreatedAt,
  };
}

function normalizeSprint(row) {
  if (!row) return null;
  return {
    id: row.Id,
    organizationId: Number(row.OrganizationId),
    teamId: row.TeamId,
    name: row.Name,
    startDate: row.StartDate,
    endDate: row.EndDate,
    isActive: Boolean(row.IsActive),
    isClosed: Boolean(row.IsClosed),
    closedAt: row.ClosedAt || null,
  };
}

function getUnresolvedDependencyCount(workItemId, organizationId) {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM WorkItemDependencies WHERE SourceWorkItemId = ? AND OrganizationId = ? AND Status != 'Resolved'"
    )
    .get(workItemId, organizationId);
  return Number(row ? row.count : 0);
}

function normalizeWorkItem(row) {
  if (!row) return null;
  const assigneeUserId = row.AssigneeUserId !== null && row.AssigneeUserId !== undefined ? Number(row.AssigneeUserId) : null;
  let assigneeName = null;
  if (assigneeUserId) {
    const u = db.prepare('SELECT FullName, Username FROM Users WHERE Id = ? AND OrganizationId = ?').get(assigneeUserId, row.OrganizationId);
    assigneeName = u ? (u.FullName || u.Username) : null;
  }
  const unresolvedDependencyCount = getUnresolvedDependencyCount(row.Id, row.OrganizationId);
  return {
    id: row.Id,
    organizationId: Number(row.OrganizationId),
    teamId: row.TeamId,
    sprintId: row.SprintId,
    parentId: row.ParentId,
    type: row.Type,
    title: row.Title,
    description: row.Description || '',
    externalDependency: row.ExternalDependency || null,
    acceptanceCriteria: row.AcceptanceCriteria || null,
    storyPoints: row.StoryPoints !== null && row.StoryPoints !== undefined ? Number(row.StoryPoints) : null,
    estimatedHours: row.EstimatedHours !== null && row.EstimatedHours !== undefined ? Number(row.EstimatedHours) : null,
    priority: VALID_PRIORITIES.has(row.Priority) ? row.Priority : 'Medium',
    status: row.Status || 'New',
    assigneeUserId,
    assigneeName,
    unresolvedDependencyCount,
    createdAt: row.CreatedAt,
  };
}

function getIsoDateStr(dateObj = new Date()) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLastNWorkdays(count = 3, referenceDate = new Date()) {
  const days = [];
  const cursor = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate()));
  while (days.length < count) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      days.unshift(getIsoDateStr(cursor));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return days;
}

function createNotification({
  organizationId,
  userId,
  type,
  title,
  message,
  relatedWorkItemId = null,
  windowKey = null,
}) {
  if (windowKey) {
    const exists = db
      .prepare('SELECT Id FROM Notifications WHERE OrganizationId = ? AND UserId = ? AND Type = ? AND WindowKey = ?')
      .get(organizationId, userId, type, windowKey);
    if (exists) return null;
  }
  const result = db.prepare(`
    INSERT INTO Notifications (OrganizationId, UserId, Type, Title, Message, RelatedWorkItemId, WindowKey, IsRead, CreatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
  `).run(
    organizationId,
    userId,
    String(type).slice(0, 50),
    String(title).slice(0, 200),
    String(message).slice(0, 600),
    relatedWorkItemId ?? null,
    windowKey ? String(windowKey).slice(0, 120) : null
  );
  return Number(result.lastInsertRowid);
}

function updateDailyProgress(organizationId, userId, pointsDelta, dateStr = getIsoDateStr()) {
  if (!userId || !Number.isFinite(pointsDelta) || pointsDelta === 0) return;
  const userRow = db.prepare('SELECT Id, DailyLimit FROM Users WHERE Id = ? AND OrganizationId = ?').get(userId, organizationId);
  if (!userRow) return;
  const dailyLimit = Math.max(1, Number(userRow.DailyLimit || DEFAULT_DAILY_POINT_LIMIT));
  const existing = db
    .prepare('SELECT Id, CompletedPoints, DailyLimit FROM DailyProgressLogs WHERE OrganizationId = ? AND UserId = ? AND Date = ?')
    .get(organizationId, userId, dateStr);
  const nextPoints = Math.max(0, Number(existing ? existing.CompletedPoints : 0) + Math.round(pointsDelta));
  const effectiveLimit = existing ? Math.max(1, Number(existing.DailyLimit || dailyLimit)) : dailyLimit;
  const isBelowLimit = nextPoints < effectiveLimit ? 1 : 0;

  if (existing) {
    db.prepare('UPDATE DailyProgressLogs SET CompletedPoints = ?, IsBelowLimit = ? WHERE Id = ?').run(
      nextPoints,
      isBelowLimit,
      existing.Id
    );
  } else {
    db.prepare(`
      INSERT INTO DailyProgressLogs (OrganizationId, UserId, Date, CompletedPoints, DailyLimit, IsBelowLimit)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(organizationId, userId, dateStr, nextPoints, effectiveLimit, isBelowLimit);
  }
}

function evaluateLowProgressForUser(userRow, referenceDate = new Date()) {
  if (!userRow || !userRow.IsActive || userRow.Role === 'Patron') {
    return { hasWarning: false, consecutiveBelowDays: 0, todayPoints: 0, dailyLimit: DEFAULT_DAILY_POINT_LIMIT };
  }
  const orgId = Number(userRow.OrganizationId);
  const dailyLimit = Math.max(1, Number(userRow.DailyLimit || DEFAULT_DAILY_POINT_LIMIT));
  const workdays = getLastNWorkdays(3, referenceDate);
  const todayStr = getIsoDateStr(referenceDate);

  const logs = db
    .prepare(
      'SELECT Date, CompletedPoints, DailyLimit, IsBelowLimit FROM DailyProgressLogs WHERE OrganizationId = ? AND UserId = ? AND Date IN (?, ?, ?)'
    )
    .all(orgId, userRow.Id, workdays[0], workdays[1], workdays[2]);
  const logMap = new Map(logs.map((l) => [l.Date, l]));

  const todayLog = logMap.get(todayStr) || db
    .prepare('SELECT CompletedPoints FROM DailyProgressLogs WHERE OrganizationId = ? AND UserId = ? AND Date = ?')
    .get(orgId, userRow.Id, todayStr);
  const todayPoints = Number(todayLog ? todayLog.CompletedPoints : 0);

  const userCreatedDate = userRow.CreatedAt ? String(userRow.CreatedAt).slice(0, 10) : '';
  const hasAllThreeExplicitLogs = workdays.every((d) => logMap.has(d));
  const userExistedForFullWindow = Boolean(userCreatedDate) && userCreatedDate <= workdays[0];

  let consecutiveBelowDays = 0;
  for (let i = workdays.length - 1; i >= 0; i -= 1) {
    const d = workdays[i];
    const log = logMap.get(d);
    if (log) {
      const below = Number(log.CompletedPoints) < Number(log.DailyLimit || dailyLimit) || Boolean(log.IsBelowLimit);
      if (below) consecutiveBelowDays += 1;
      else break;
    } else if (userExistedForFullWindow) {
      consecutiveBelowDays += 1;
    } else {
      break;
    }
  }

  const shouldWarn = (hasAllThreeExplicitLogs || userExistedForFullWindow) && consecutiveBelowDays >= 3;
  if (shouldWarn) {
    const windowKey = `LowProgress:${workdays[0]}..${workdays[2]}:User:${userRow.Id}`;
    const displayName = userRow.FullName || userRow.Username;

    // 1. Çalışanın kendisine bildirim
    createNotification({
      organizationId: orgId,
      userId: userRow.Id,
      type: 'LowProgressWarning',
      title: 'Günlük Puan Hedefi Uyarısı',
      message: `${workdays[0]} - ${workdays[2]} tarihleri arasında 3 ardışık iş günü boyunca günlük puan limitinizin (${dailyLimit} SP) altında kaldınız.`,
      windowKey,
    });

    // 2. İlgili ekibin Leader kullanıcılarına bildirim
    if (userRow.TeamId) {
      const leaders = db
        .prepare("SELECT Id FROM Users WHERE OrganizationId = ? AND TeamId = ? AND Role = 'Leader' AND IsActive = 1")
        .all(orgId, userRow.TeamId);
      for (const leader of leaders) {
        if (leader.Id === userRow.Id) continue;
        createNotification({
          organizationId: orgId,
          userId: leader.Id,
          type: 'LowProgressWarning',
          title: `Ekip Üyesi Limit Altı Uyarısı: ${displayName}`,
          message: `${displayName}, ${workdays[0]} - ${workdays[2]} arasındaki 3 ardışık iş gününde günlük ${dailyLimit} SP hedefinin altında kaldı.`,
          windowKey,
        });
      }
    }
  }

  return { hasWarning: shouldWarn, consecutiveBelowDays, todayPoints, dailyLimit };
}

function evaluateLowProgressForTeam(organizationId, teamId) {
  if (!teamId) return;
  const users = db
    .prepare("SELECT * FROM Users WHERE OrganizationId = ? AND TeamId = ? AND Role != 'Patron' AND IsActive = 1")
    .all(organizationId, teamId);
  for (const u of users) {
    evaluateLowProgressForUser(u);
  }
}

function normalizeNotification(row) {
  if (!row) return null;
  return {
    id: row.Id,
    organizationId: Number(row.OrganizationId),
    userId: Number(row.UserId),
    type: row.Type,
    title: row.Title,
    message: row.Message,
    relatedWorkItemId: row.RelatedWorkItemId ?? null,
    isRead: Boolean(row.IsRead),
    createdAt: row.CreatedAt,
  };
}

function normalizeDependency(row) {
  if (!row) return null;
  return {
    id: row.Id,
    organizationId: Number(row.OrganizationId),
    sourceWorkItemId: Number(row.SourceWorkItemId),
    sourceWorkItemTitle: row.SourceWorkItemTitle || '',
    sourceWorkItemType: row.SourceWorkItemType || 'UserStory',
    sourceWorkItemStatus: row.SourceWorkItemStatus || 'New',
    sourceTeamId: Number(row.SourceTeamId),
    sourceTeamName: row.SourceTeamName || '',
    sourceTeamColor: row.SourceTeamColor || '#0078D4',
    targetTeamId: Number(row.TargetTeamId),
    targetTeamName: row.TargetTeamName || '',
    targetTeamColor: row.TargetTeamColor || '#0078D4',
    description: row.Description || '',
    status: VALID_DEPENDENCY_STATUSES.has(row.Status) ? row.Status : 'Pending',
    resolvedByUserId: row.ResolvedByUserId ?? null,
    resolvedByName: row.ResolvedByName || null,
    resolvedAt: row.ResolvedAt || null,
    createdAt: row.CreatedAt,
  };
}

function getDependencyByIdWithJoins(depId, organizationId) {
  return db.prepare(`
    SELECT d.*,
      w.Title AS SourceWorkItemTitle,
      w.Type AS SourceWorkItemType,
      w.Status AS SourceWorkItemStatus,
      st.Name AS SourceTeamName,
      st.IconColor AS SourceTeamColor,
      tt.Name AS TargetTeamName,
      tt.IconColor AS TargetTeamColor,
      ru.FullName AS ResolvedByName
    FROM WorkItemDependencies d
    INNER JOIN WorkItems w ON w.Id = d.SourceWorkItemId AND w.OrganizationId = d.OrganizationId
    INNER JOIN Teams st ON st.Id = d.SourceTeamId AND st.OrganizationId = d.OrganizationId
    INNER JOIN Teams tt ON tt.Id = d.TargetTeamId AND tt.OrganizationId = d.OrganizationId
    LEFT JOIN Users ru ON ru.Id = d.ResolvedByUserId AND ru.OrganizationId = d.OrganizationId
    WHERE d.Id = ? AND d.OrganizationId = ?
  `).get(depId, organizationId);
}

function normalizeComment(row) {
  if (!row) return null;
  return {
    id: row.Id,
    workItemId: row.WorkItemId,
    authorName: row.AuthorName || 'Ekip Üyesi',
    content: row.Content,
    createdAt: row.CreatedAt,
  };
}

function normalizeActivity(row) {
  if (!row) return null;
  return {
    id: row.Id,
    workItemId: row.WorkItemId,
    action: row.Action,
    fieldName: row.FieldName,
    oldValue: row.OldValue ?? null,
    newValue: row.NewValue ?? null,
    createdAt: row.CreatedAt,
  };
}

function recordActivity(workItemId, action, fieldName, oldValue, newValue) {
  db.prepare(`
    INSERT INTO WorkItemActivities (WorkItemId, Action, FieldName, OldValue, NewValue, CreatedAt)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
  `).run(
    workItemId,
    action,
    fieldName,
    oldValue === null || oldValue === undefined ? null : String(oldValue),
    newValue === null || newValue === undefined ? null : String(newValue)
  );
}

function getSprintDisplayLabel(sprintId, organizationId) {
  if (!sprintId) return 'Backlog';
  const row = db.prepare('SELECT Name FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(sprintId, organizationId);
  return row ? row.Name : `Sprint #${sprintId}`;
}

function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    res.end(content);
  });
}

function handleStaticRequest(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const resolvedPath = path.resolve(DIST_DIR, relativePath);

  if (resolvedPath !== DIST_DIR && !resolvedPath.startsWith(DIST_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
    serveStaticFile(res, resolvedPath);
    return;
  }

  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    serveStaticFile(res, indexHtml);
    return;
  }

  res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Frontend build not found. Run npm run build first.');
}

// ====================================================================
// API ROUTER
// ====================================================================

async function handleApiRequest(req, res, pathname, searchParams) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, buildCorsHeaders(req));
    res.end();
    return;
  }

  const clientIp = getClientIp(req);

  // GET /api/health (Public)
  if (pathname === '/api/health') {
    return sendJson(req, res, 200, { status: 'healthy', timestamp: new Date().toISOString() });
  }

  // ----------------------------------------------------
  // MULTI-TENANT AUTH ENDPOINTS
  // ----------------------------------------------------

  // POST /api/auth/register-company (Open SaaS Company + Patron Registration; NO employee self-reg)
  if (req.method === 'POST' && pathname === '/api/auth/register-company') {
    if (isSlidingWindowLimited(registerAttemptsByIp, clientIp, REGISTER_RATE_LIMIT_MAX, REGISTER_RATE_LIMIT_WINDOW_MS)) {
      return sendJson(req, res, 429, { message: 'Çok fazla kayıt denemesi. Lütfen 15 dakika sonra tekrar deneyiniz.' });
    }

    const body = await parseBody(req);
    const companyName = typeof body.companyName === 'string'
      ? body.companyName.trim()
      : (typeof body.organizationName === 'string' ? body.organizationName.trim() : '');
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (companyName.length < 2 || companyName.length > 160) {
      return sendJson(req, res, 400, { message: 'Şirket / Organizasyon adı 2 ile 160 karakter arasında olmalıdır.' });
    }
    if (fullName.length < 2 || fullName.length > 120) {
      return sendJson(req, res, 400, { message: 'Ad Soyad 2 ile 120 karakter arasında olmalıdır.' });
    }
    if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
      return sendJson(req, res, 400, { message: 'Kullanıcı adı 3-50 karakter olmalı; yalnızca küçük harf, rakam ve . _ - içerebilir.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return sendJson(req, res, 400, { message: 'Geçerli bir kurumsal e-posta adresi giriniz.' });
    }
    const pwError = validatePasswordPolicy(password);
    if (pwError) {
      return sendJson(req, res, 400, { message: pwError });
    }

    const dup = db.prepare('SELECT Id FROM Users WHERE lower(Username) = ? OR lower(Email) = ?').get(username, email);
    if (dup) {
      return sendJson(req, res, 409, { message: 'Bu kullanıcı adı veya e-posta adresi zaten kayıtlı.' });
    }

    recordSlidingWindowHit(registerAttemptsByIp, clientIp, REGISTER_RATE_LIMIT_WINDOW_MS);

    let createdUserRow = null;
    let orgId = null;
    let orgSlug = '';
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      orgSlug = generateUniqueOrgSlug(db, companyName);
      const orgResult = db.prepare(`
        INSERT INTO Organizations (Name, Slug, CreatedAt)
        VALUES (?, ?, datetime('now'))
      `).run(companyName, orgSlug);
      orgId = Number(orgResult.lastInsertRowid);

      const pwHash = hashPassword(password);
      const insertUser = db.prepare(`
        INSERT INTO Users (OrganizationId, TeamId, Username, Email, FullName, PasswordHash, Role, IsActive, MustChangePassword, FailedLoginAttempts, CreatedAt)
        VALUES (?, NULL, ?, ?, ?, ?, 'Patron', 1, 0, 0, datetime('now'))
      `).run(orgId, username, email, fullName, pwHash);

      const userId = Number(insertUser.lastInsertRowid);
      db.prepare(`
        INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies)
        VALUES (?, 1, 1, 1, 1, 1)
      `).run(userId);

      createdUserRow = db.prepare('SELECT * FROM Users WHERE Id = ?').get(userId);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const user = normalizeUser(createdUserRow);
    const accessToken = signAccessToken(user);
    const refresh = issueRefreshToken(user.id);

    writeAuditLog({
      organizationId: orgId,
      userId: user.id,
      teamId: null,
      action: 'COMPANY_REGISTERED',
      targetType: 'Organization',
      targetId: orgId,
      details: `${companyName} (${orgSlug}) oluşturuldu; Patron hesabı: ${user.username}.`,
      ipAddress: clientIp,
    });

    return sendJson(
      req,
      res,
      201,
      {
        accessToken,
        user,
        organization: { id: orgId, name: companyName, slug: orgSlug },
      },
      { 'Set-Cookie': buildRefreshCookie(req, refresh.raw, REFRESH_TOKEN_TTL_DAYS * 24 * 3600) }
    );
  }

  // POST /api/auth/login
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    if (isSlidingWindowLimited(loginAttemptsByIp, clientIp, IP_RATE_LIMIT_MAX, IP_RATE_LIMIT_WINDOW_MS)) {
      writeAuditLog({
        action: 'LOGIN_RATE_LIMITED',
        targetType: 'Auth',
        details: 'IP tabanlı hız sınırı aşıldı.',
        ipAddress: clientIp,
      });
      return sendJson(req, res, 429, { message: 'Çok fazla başarısız giriş denemesi. Lütfen 15 dakika sonra tekrar deneyiniz.' });
    }

    const body = await parseBody(req);
    const identifier = typeof body.username === 'string'
      ? body.username.trim().toLowerCase()
      : (typeof body.email === 'string' ? body.email.trim().toLowerCase() : '');
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      return sendJson(req, res, 400, { message: 'Kullanıcı adı/e-posta ve şifre zorunludur.' });
    }

    const userRow = db.prepare(`
      SELECT * FROM Users
      WHERE lower(Username) = ? OR lower(Email) = ?
      LIMIT 1
    `).get(identifier, identifier);

    if (!userRow) {
      verifyPassword(password, '');
      recordSlidingWindowHit(loginAttemptsByIp, clientIp, IP_RATE_LIMIT_WINDOW_MS);
      writeAuditLog({
        action: 'LOGIN_FAILED',
        targetType: 'Auth',
        details: `Tanımsız kullanıcı denemesi: ${identifier.slice(0, 80)}`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 401, { message: 'Kullanıcı adı veya şifre hatalı.' });
    }

    if (!userRow.IsActive) {
      writeAuditLog({
        organizationId: userRow.OrganizationId,
        userId: userRow.Id,
        teamId: userRow.TeamId ?? null,
        action: 'LOGIN_FAILED',
        targetType: 'User',
        targetId: userRow.Id,
        details: 'Pasif hesap ile giriş denemesi.',
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: 'Bu hesap devre dışı bırakılmıştır. Yöneticinizle iletişime geçiniz.' });
    }

    if (userRow.LockoutEnd) {
      const lockoutTime = Date.parse(userRow.LockoutEnd);
      if (!Number.isNaN(lockoutTime) && lockoutTime > Date.now()) {
        const remainingMin = Math.max(1, Math.ceil((lockoutTime - Date.now()) / 60000));
        return sendJson(req, res, 423, {
          message: `Hesap çok fazla hatalı deneme nedeniyle kilitlendi. ${remainingMin} dakika sonra tekrar deneyiniz.`,
        });
      }
    }

    const valid = verifyPassword(password, userRow.PasswordHash);
    if (!valid) {
      recordSlidingWindowHit(loginAttemptsByIp, clientIp, IP_RATE_LIMIT_WINDOW_MS);
      const nextAttempts = Number(userRow.FailedLoginAttempts || 0) + 1;
      if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
        const lockoutEnd = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        db.prepare('UPDATE Users SET FailedLoginAttempts = ?, LockoutEnd = ? WHERE Id = ?').run(nextAttempts, lockoutEnd, userRow.Id);
        writeAuditLog({
          organizationId: userRow.OrganizationId,
          userId: userRow.Id,
          teamId: userRow.TeamId ?? null,
          action: 'ACCOUNT_LOCKED',
          targetType: 'User',
          targetId: userRow.Id,
          details: `${MAX_FAILED_ATTEMPTS} hatalı deneme nedeniyle hesap ${LOCKOUT_MINUTES} dakika kilitlendi.`,
          ipAddress: clientIp,
        });
        return sendJson(req, res, 423, {
          message: `Çok fazla hatalı deneme. Hesabınız ${LOCKOUT_MINUTES} dakika süreyle kilitlendi.`,
        });
      }
      db.prepare('UPDATE Users SET FailedLoginAttempts = ? WHERE Id = ?').run(nextAttempts, userRow.Id);
      writeAuditLog({
        organizationId: userRow.OrganizationId,
        userId: userRow.Id,
        teamId: userRow.TeamId ?? null,
        action: 'LOGIN_FAILED',
        targetType: 'User',
        targetId: userRow.Id,
        details: `Hatalı şifre denemesi (${nextAttempts}/${MAX_FAILED_ATTEMPTS}).`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 401, { message: 'Kullanıcı adı veya şifre hatalı.' });
    }

    loginAttemptsByIp.delete(clientIp);
    db.prepare('UPDATE Users SET FailedLoginAttempts = 0, LockoutEnd = NULL WHERE Id = ?').run(userRow.Id);

    const freshRow = db.prepare('SELECT * FROM Users WHERE Id = ?').get(userRow.Id);
    const user = normalizeUser(freshRow);
    const accessToken = signAccessToken(user);
    const refresh = issueRefreshToken(user.id);

    writeAuditLog({
      organizationId: user.organizationId,
      userId: user.id,
      teamId: user.teamId,
      action: 'LOGIN_SUCCESS',
      targetType: 'User',
      targetId: user.id,
      details: `${user.username} oturum açtı.`,
      ipAddress: clientIp,
    });

    return sendJson(
      req,
      res,
      200,
      { accessToken, user },
      { 'Set-Cookie': buildRefreshCookie(req, refresh.raw, REFRESH_TOKEN_TTL_DAYS * 24 * 3600) }
    );
  }

  // POST /api/auth/refresh
  if (req.method === 'POST' && pathname === '/api/auth/refresh') {
    if (!checkCsrfGuard(req)) {
      return sendJson(req, res, 403, { message: 'Geçersiz istek kaynağı.' });
    }
    const cookies = parseCookies(req);
    const rawRefresh = cookies[REFRESH_COOKIE_NAME];
    if (!rawRefresh) {
      return sendJson(req, res, 401, { message: 'Yenileme oturumu bulunamadı.' });
    }
    const tokenHash = hashToken(rawRefresh);
    const tokenRow = db.prepare('SELECT * FROM RefreshTokens WHERE TokenHash = ?').get(tokenHash);
    if (!tokenRow || tokenRow.RevokedAt) {
      return sendJson(req, res, 401, { message: 'Yenileme oturumu geçersiz veya iptal edilmiş.' }, {
        'Set-Cookie': buildRefreshCookie(req, '', 0),
      });
    }
    if (Date.parse(tokenRow.ExpiresAt) <= Date.now()) {
      db.prepare("UPDATE RefreshTokens SET RevokedAt = datetime('now') WHERE Id = ?").run(tokenRow.Id);
      return sendJson(req, res, 401, { message: 'Yenileme oturumunun süresi dolmuş.' }, {
        'Set-Cookie': buildRefreshCookie(req, '', 0),
      });
    }

    const userRow = db.prepare('SELECT * FROM Users WHERE Id = ?').get(tokenRow.UserId);
    if (!userRow || !userRow.IsActive) {
      db.prepare("UPDATE RefreshTokens SET RevokedAt = datetime('now') WHERE Id = ?").run(tokenRow.Id);
      return sendJson(req, res, 401, { message: 'Kullanıcı aktif değil.' }, {
        'Set-Cookie': buildRefreshCookie(req, '', 0),
      });
    }

    db.prepare("UPDATE RefreshTokens SET RevokedAt = datetime('now') WHERE Id = ?").run(tokenRow.Id);
    const user = normalizeUser(userRow);
    const accessToken = signAccessToken(user);
    const nextRefresh = issueRefreshToken(user.id);

    return sendJson(
      req,
      res,
      200,
      { accessToken, user },
      { 'Set-Cookie': buildRefreshCookie(req, nextRefresh.raw, REFRESH_TOKEN_TTL_DAYS * 24 * 3600) }
    );
  }

  // POST /api/auth/logout
  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    if (!checkCsrfGuard(req)) {
      return sendJson(req, res, 403, { message: 'Geçersiz istek kaynağı.' });
    }
    const cookies = parseCookies(req);
    const rawRefresh = cookies[REFRESH_COOKIE_NAME];
    let auditUser = null;
    if (rawRefresh) {
      const tokenHash = hashToken(rawRefresh);
      const tokenRow = db.prepare('SELECT * FROM RefreshTokens WHERE TokenHash = ?').get(tokenHash);
      if (tokenRow) {
        db.prepare("UPDATE RefreshTokens SET RevokedAt = datetime('now') WHERE Id = ?").run(tokenRow.Id);
        auditUser = db.prepare('SELECT Id, OrganizationId, TeamId, Username FROM Users WHERE Id = ?').get(tokenRow.UserId);
      }
    }
    if (!auditUser && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      const payload = verifyAccessToken(req.headers.authorization.slice(7).trim());
      if (payload && payload.sub) {
        auditUser = db.prepare('SELECT Id, OrganizationId, TeamId, Username FROM Users WHERE Id = ?').get(parseInt(payload.sub, 10));
      }
    }
    if (auditUser) {
      writeAuditLog({
        organizationId: auditUser.OrganizationId,
        userId: auditUser.Id,
        teamId: auditUser.TeamId ?? null,
        action: 'LOGOUT',
        targetType: 'User',
        targetId: auditUser.Id,
        details: `${auditUser.Username} çıkış yaptı.`,
        ipAddress: clientIp,
      });
    }
    return sendJson(
      req,
      res,
      200,
      { message: 'Başarıyla çıkış yapıldı.' },
      { 'Set-Cookie': buildRefreshCookie(req, '', 0) }
    );
  }

  // GET /api/auth/me
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const user = authenticateRequest(req, res, { allowMustChangePassword: true });
    if (!user) return;
    return sendJson(req, res, 200, user);
  }

  // POST /api/auth/change-password
  if (req.method === 'POST' && pathname === '/api/auth/change-password') {
    const user = authenticateRequest(req, res, { allowMustChangePassword: true });
    if (!user) return;

    const body = await parseBody(req);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    const pwError = validatePasswordPolicy(newPassword);
    if (pwError) {
      return sendJson(req, res, 400, { message: pwError });
    }
    if (currentPassword === newPassword) {
      return sendJson(req, res, 400, { message: 'Yeni şifreniz mevcut şifrenizden farklı olmalıdır.' });
    }

    const userRow = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(user.id, user.organizationId);
    if (!userRow || !verifyPassword(currentPassword, userRow.PasswordHash)) {
      return sendJson(req, res, 401, { message: 'Mevcut şifreniz hatalı.' });
    }

    const newHash = hashPassword(newPassword);
    db.prepare(`
      UPDATE Users
      SET PasswordHash = ?, MustChangePassword = 0, FailedLoginAttempts = 0, LockoutEnd = NULL
      WHERE Id = ? AND OrganizationId = ?
    `).run(newHash, user.id, user.organizationId);

    revokeAllUserRefreshTokens(user.id);
    const updatedRow = db.prepare('SELECT * FROM Users WHERE Id = ?').get(user.id);
    const updatedUser = normalizeUser(updatedRow);
    const accessToken = signAccessToken(updatedUser);
    const refresh = issueRefreshToken(updatedUser.id);

    writeAuditLog({
      organizationId: updatedUser.organizationId,
      userId: updatedUser.id,
      teamId: updatedUser.teamId,
      action: 'PASSWORD_CHANGED',
      targetType: 'User',
      targetId: updatedUser.id,
      details: `${updatedUser.username} şifresini güncelledi.`,
      ipAddress: clientIp,
    });

    return sendJson(
      req,
      res,
      200,
      { accessToken, user: updatedUser },
      { 'Set-Cookie': buildRefreshCookie(req, refresh.raw, REFRESH_TOKEN_TTL_DAYS * 24 * 3600) }
    );
  }

  // ----------------------------------------------------
  // ALL REMAINING ENDPOINTS REQUIRE AUTH + TENANT SCOPE
  // ----------------------------------------------------
  const currentUser = authenticateRequest(req, res);
  if (!currentUser) return;
  const orgId = currentUser.organizationId;

  // ----------------------------------------------------
  // USER MANAGEMENT & AUDIT LOGS (Scoped to OrganizationId)
  // ----------------------------------------------------

  if (req.method === 'GET' && pathname === '/api/users') {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Kullanıcı listesini görüntüleme yetkiniz yok.' });
    }
    const rows =
      currentUser.role === 'Patron'
        ? db.prepare("SELECT * FROM Users WHERE OrganizationId = ? ORDER BY CASE Role WHEN 'Patron' THEN 0 WHEN 'Leader' THEN 1 ELSE 2 END, CreatedAt ASC").all(orgId)
        : db.prepare("SELECT * FROM Users WHERE OrganizationId = ? AND TeamId = ? ORDER BY CASE Role WHEN 'Leader' THEN 0 ELSE 1 END, CreatedAt ASC").all(orgId, currentUser.teamId);
    return sendJson(req, res, 200, rows.map(normalizeUser));
  }

  if (req.method === 'POST' && pathname === '/api/users') {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'User',
        details: 'Yetkisiz kullanıcı oluşturma denemesi.',
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: 'Kullanıcı oluşturma yetkiniz yok.' });
    }

    const body = await parseBody(req);
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const requestedRole = typeof body.role === 'string' ? body.role.trim() : 'Member';
    const requestedTeamId = body.teamId !== null && body.teamId !== undefined && body.teamId !== ''
      ? parseInt(body.teamId, 10)
      : null;

    if (fullName.length < 2 || fullName.length > 120) {
      return sendJson(req, res, 400, { message: 'Ad Soyad 2 ile 120 karakter arasında olmalıdır.' });
    }
    if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
      return sendJson(req, res, 400, { message: 'Kullanıcı adı 3-50 karakter olmalı; yalnızca küçük harf, rakam ve . _ - içerebilir.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return sendJson(req, res, 400, { message: 'Geçerli bir e-posta adresi giriniz.' });
    }
    if (!VALID_ROLES.has(requestedRole)) {
      return sendJson(req, res, 400, { message: 'Geçersiz rol seçimi.' });
    }
    const pwError = validatePasswordPolicy(password);
    if (pwError) {
      return sendJson(req, res, 400, { message: pwError });
    }

    let finalRole = requestedRole;
    let finalTeamId = requestedTeamId;

    if (currentUser.role === 'Leader') {
      if (requestedRole !== 'Member') {
        return sendJson(req, res, 403, { message: 'Takım Lideri yalnızca kendi ekibine Member (Üye) ekleyebilir.' });
      }
      finalRole = 'Member';
      finalTeamId = currentUser.teamId;
    } else if (finalRole === 'Patron') {
      finalTeamId = null;
    }

    if (finalRole !== 'Patron') {
      if (!finalTeamId) {
        return sendJson(req, res, 400, { message: 'Leader ve Member rolleri için bir ekip seçilmelidir.' });
      }
      const teamExists = db.prepare('SELECT Id FROM Teams WHERE Id = ? AND OrganizationId = ?').get(finalTeamId, orgId);
      if (!teamExists) {
        return sendJson(req, res, 404, { message: 'Seçilen ekip şirketinizde bulunamadı.' });
      }
    }

    const dup = db.prepare('SELECT Id FROM Users WHERE lower(Username) = ? OR lower(Email) = ?').get(username, email);
    if (dup) {
      return sendJson(req, res, 409, { message: 'Bu kullanıcı adı veya e-posta adresi zaten kayıtlı.' });
    }

    const pwHash = hashPassword(password);
    const defaultPerms = defaultPermissionsForRole(finalRole);
    const incomingPerms = body.permissions && typeof body.permissions === 'object' ? body.permissions : {};

    const canCreateEpic = finalRole === 'Member' ? Boolean(incomingPerms.canCreateEpic) : defaultPerms.canCreateEpic;
    const canCreateFeature = finalRole === 'Member' ? Boolean(incomingPerms.canCreateFeature) : defaultPerms.canCreateFeature;
    const canCreateUserStory = finalRole === 'Member' ? Boolean(incomingPerms.canCreateUserStory) : defaultPerms.canCreateUserStory;
    const canCreateSprint = finalRole === 'Member' ? Boolean(incomingPerms.canCreateSprint) : defaultPerms.canCreateSprint;
    const canManageDependencies = finalRole === 'Member' ? Boolean(incomingPerms.canManageDependencies) : defaultPerms.canManageDependencies;

    const rawDailyLimit = body.dailyLimit !== undefined && body.dailyLimit !== null && body.dailyLimit !== ''
      ? parseInt(body.dailyLimit, 10)
      : DEFAULT_DAILY_POINT_LIMIT;
    const dailyLimit = Number.isInteger(rawDailyLimit) && rawDailyLimit >= 1 && rawDailyLimit <= 100
      ? rawDailyLimit
      : DEFAULT_DAILY_POINT_LIMIT;

    const result = db.prepare(`
      INSERT INTO Users (OrganizationId, TeamId, Username, Email, FullName, PasswordHash, Role, IsActive, MustChangePassword, FailedLoginAttempts, DailyLimit, CreatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, datetime('now'))
    `).run(orgId, finalTeamId, username, email, fullName, pwHash, finalRole, dailyLimit);

    const newUserId = Number(result.lastInsertRowid);
    db.prepare(`
      INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      newUserId,
      canCreateEpic ? 1 : 0,
      canCreateFeature ? 1 : 0,
      canCreateUserStory ? 1 : 0,
      canCreateSprint ? 1 : 0,
      canManageDependencies ? 1 : 0
    );

    const created = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(newUserId, orgId);
    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: finalTeamId,
      action: 'USER_CREATED',
      targetType: 'User',
      targetId: newUserId,
      details: `${username} (${finalRole}) oluşturuldu; ilk girişte şifre değişimi zorunlu.`,
      ipAddress: clientIp,
    });

    return sendJson(req, res, 201, normalizeUser(created));
  }

  const userStatusMatch = pathname.match(/^\/api\/users\/(\d+)\/status$/);
  if (req.method === 'PUT' && userStatusMatch) {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Kullanıcı durumunu değiştirme yetkiniz yok.' });
    }
    const targetId = parseInt(userStatusMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    if (!target) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    if (target.Id === currentUser.id) {
      return sendJson(req, res, 400, { message: 'Kendi hesabınızı devre dışı bırakamazsınız.' });
    }
    if (currentUser.role === 'Leader' && (target.Role !== 'Member' || target.TeamId !== currentUser.teamId)) {
      return sendJson(req, res, 403, { message: 'Yalnızca kendi ekibinizdeki üyelerin durumunu değiştirebilirsiniz.' });
    }

    const body = await parseBody(req);
    const isActive = Boolean(body.isActive);
    db.prepare('UPDATE Users SET IsActive = ? WHERE Id = ? AND OrganizationId = ?').run(isActive ? 1 : 0, targetId, orgId);
    if (!isActive) {
      revokeAllUserRefreshTokens(targetId);
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: target.TeamId ?? null,
      action: 'USER_STATUS_CHANGED',
      targetType: 'User',
      targetId,
      details: `${target.Username} durumu ${isActive ? 'Aktif' : 'Pasif'} yapıldı.`,
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  const userResetPwMatch = pathname.match(/^\/api\/users\/(\d+)\/reset-password$/);
  if (req.method === 'POST' && userResetPwMatch) {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Şifre sıfırlama yetkiniz yok.' });
    }
    const targetId = parseInt(userResetPwMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    if (!target) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    if (currentUser.role === 'Leader' && (target.Role !== 'Member' || target.TeamId !== currentUser.teamId)) {
      return sendJson(req, res, 403, { message: 'Yalnızca kendi ekibinizdeki üyelerin şifresini sıfırlayabilirsiniz.' });
    }

    const body = await parseBody(req);
    const tempPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const pwError = validatePasswordPolicy(tempPassword);
    if (pwError) {
      return sendJson(req, res, 400, { message: pwError });
    }

    const pwHash = hashPassword(tempPassword);
    db.prepare(`
      UPDATE Users
      SET PasswordHash = ?, MustChangePassword = 1, FailedLoginAttempts = 0, LockoutEnd = NULL
      WHERE Id = ? AND OrganizationId = ?
    `).run(pwHash, targetId, orgId);
    revokeAllUserRefreshTokens(targetId);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: target.TeamId ?? null,
      action: 'PASSWORD_RESET',
      targetType: 'User',
      targetId,
      details: `${target.Username} için geçici şifre atandı (ilk girişte değişim zorunlu).`,
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  const userPermMatch = pathname.match(/^\/api\/users\/(\d+)\/permissions$/);
  if (req.method === 'PUT' && userPermMatch) {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Yetki bayraklarını güncelleme yetkiniz yok.' });
    }
    const targetId = parseInt(userPermMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    if (!target) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    if (target.Role !== 'Member') {
      return sendJson(req, res, 400, { message: 'Patron ve Leader rolleri zaten tüm operasyonel yetkilere sahiptir.' });
    }
    if (currentUser.role === 'Leader' && target.TeamId !== currentUser.teamId) {
      return sendJson(req, res, 403, { message: 'Yalnızca kendi ekibinizdeki üyelerin yetkilerini güncelleyebilirsiniz.' });
    }

    const body = await parseBody(req);
    const existingPerm = db.prepare('SELECT * FROM UserPermissions WHERE UserId = ?').get(targetId);
    const canCreateEpic = body.canCreateEpic !== undefined ? Boolean(body.canCreateEpic) : Boolean(existingPerm && existingPerm.CanCreateEpic);
    const canCreateFeature = body.canCreateFeature !== undefined ? Boolean(body.canCreateFeature) : Boolean(existingPerm && existingPerm.CanCreateFeature);
    const canCreateUserStory = body.canCreateUserStory !== undefined ? Boolean(body.canCreateUserStory) : Boolean(existingPerm && existingPerm.CanCreateUserStory);
    const canCreateSprint = body.canCreateSprint !== undefined ? Boolean(body.canCreateSprint) : Boolean(existingPerm && existingPerm.CanCreateSprint);
    const canManageDependencies = body.canManageDependencies !== undefined ? Boolean(body.canManageDependencies) : Boolean(existingPerm && existingPerm.CanManageDependencies);

    if (existingPerm) {
      db.prepare(`
        UPDATE UserPermissions
        SET CanCreateEpic = ?, CanCreateFeature = ?, CanCreateUserStory = ?, CanCreateSprint = ?, CanManageDependencies = ?
        WHERE UserId = ?
      `).run(
        canCreateEpic ? 1 : 0,
        canCreateFeature ? 1 : 0,
        canCreateUserStory ? 1 : 0,
        canCreateSprint ? 1 : 0,
        canManageDependencies ? 1 : 0,
        targetId
      );
    } else {
      db.prepare(`
        INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        targetId,
        canCreateEpic ? 1 : 0,
        canCreateFeature ? 1 : 0,
        canCreateUserStory ? 1 : 0,
        canCreateSprint ? 1 : 0,
        canManageDependencies ? 1 : 0
      );
    }

    const grantedFlags = [
      canCreateEpic ? 'Epic' : null,
      canCreateFeature ? 'Feature' : null,
      canCreateUserStory ? 'UserStory' : null,
      canCreateSprint ? 'Sprint' : null,
      canManageDependencies ? 'Bağımlılık' : null,
    ].filter(Boolean);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: target.TeamId ?? null,
      action: 'PERMISSIONS_UPDATED',
      targetType: 'User',
      targetId,
      details: `${target.Username} izinleri güncellendi: ${grantedFlags.length ? grantedFlags.join(', ') : 'Yok'}.`,
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  if (req.method === 'GET' && pathname === '/api/audit-logs') {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Denetim kayıtlarını görüntüleme yetkiniz yok.' });
    }
    const rawLimit = parseInt(searchParams.get('limit') || '100', 10);
    const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 300) : 100;

    const rows =
      currentUser.role === 'Patron'
        ? db.prepare(`
            SELECT a.*, u.FullName AS UserFullName, u.Username AS UserUsername, u.Role AS UserRole
            FROM AuditLogs a
            LEFT JOIN Users u ON u.Id = a.UserId
            WHERE a.OrganizationId = ?
            ORDER BY a.CreatedAt DESC, a.Id DESC
            LIMIT ?
          `).all(orgId, limit)
        : db.prepare(`
            SELECT a.*, u.FullName AS UserFullName, u.Username AS UserUsername, u.Role AS UserRole
            FROM AuditLogs a
            LEFT JOIN Users u ON u.Id = a.UserId
            WHERE a.OrganizationId = ? AND a.TeamId = ?
            ORDER BY a.CreatedAt DESC, a.Id DESC
            LIMIT ?
          `).all(orgId, currentUser.teamId, limit);

    return sendJson(req, res, 200, rows.map(normalizeAuditLog));
  }

  // ----------------------------------------------------
  // TEAMS ENDPOINTS (Strictly scoped to OrganizationId)
  // ----------------------------------------------------

  // GET /api/teams/directory — Minimal list of ALL teams within current organization (for dependency targets)
  if (req.method === 'GET' && pathname === '/api/teams/directory') {
    const rows = db
      .prepare('SELECT Id, Name, IconColor FROM Teams WHERE OrganizationId = ? ORDER BY Name ASC, Id ASC')
      .all(orgId);
    return sendJson(
      req,
      res,
      200,
      rows.map((r) => ({ id: r.Id, name: r.Name, iconColor: r.IconColor || '#0078D4' }))
    );
  }

  if (req.method === 'GET' && pathname === '/api/teams') {
    const rows =
      currentUser.role === 'Patron'
        ? db.prepare('SELECT * FROM Teams WHERE OrganizationId = ? ORDER BY CreatedAt ASC, Id ASC').all(orgId)
        : db.prepare('SELECT * FROM Teams WHERE OrganizationId = ? AND Id = ? ORDER BY CreatedAt ASC, Id ASC').all(orgId, currentUser.teamId);
    return sendJson(req, res, 200, rows.map(normalizeTeam));
  }

  const teamIdMatch = pathname.match(/^\/api\/teams\/(\d+)$/);
  if (req.method === 'GET' && teamIdMatch) {
    const id = parseInt(teamIdMatch[1], 10);
    const row = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(id, orgId);
    if (!row) {
      return sendJson(req, res, 404, { message: `ID'si ${id} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, row)) {
      return sendJson(req, res, 403, { message: 'Bu ekibi görüntüleme yetkiniz yok.' });
    }
    return sendJson(req, res, 200, normalizeTeam(row));
  }

  if (req.method === 'POST' && pathname === '/api/teams') {
    if (currentUser.role !== 'Patron') {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'Team',
        details: 'Yetkisiz ekip oluşturma denemesi.',
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: 'Yeni ekip oluşturma yetkisi yalnızca Patron rolündedir.' });
    }

    const body = await parseBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const iconColor = typeof body.iconColor === 'string' && body.iconColor.trim() ? body.iconColor.trim() : '#0078D4';

    if (name.length < 2 || name.length > 200) {
      return sendJson(req, res, 400, { message: 'Ekip adı 2 ile 200 karakter arasında olmalıdır.' });
    }

    const result = db.prepare(`
      INSERT INTO Teams (OrganizationId, Name, Description, IconColor, CreatedAt)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).run(orgId, name, description, iconColor);

    const createdId = Number(result.lastInsertRowid);
    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: createdId,
      action: 'TEAM_CREATED',
      targetType: 'Team',
      targetId: createdId,
      details: `${name} ekibi oluşturuldu.`,
      ipAddress: clientIp,
    });

    const created = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(createdId, orgId);
    return sendJson(req, res, 201, normalizeTeam(created));
  }

  if (req.method === 'PUT' && teamIdMatch) {
    if (currentUser.role !== 'Patron') {
      return sendJson(req, res, 403, { message: 'Ekip bilgilerini güncelleme yetkisi yalnızca Patron rolündedir.' });
    }
    const id = parseInt(teamIdMatch[1], 10);
    const existing = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(id, orgId);
    if (!existing) {
      return sendJson(req, res, 404, { message: `ID'si ${id} olan ekip bulunamadı.` });
    }

    const body = await parseBody(req);
    const name = body.name !== undefined
      ? (typeof body.name === 'string' ? body.name.trim() : '')
      : existing.Name;
    const description = body.description !== undefined
      ? (typeof body.description === 'string' ? body.description.trim() : '')
      : existing.Description;
    const iconColor = typeof body.iconColor === 'string' && body.iconColor.trim()
      ? body.iconColor.trim()
      : existing.IconColor;

    if (name.length < 2 || name.length > 200) {
      return sendJson(req, res, 400, { message: 'Ekip adı 2 ile 200 karakter arasında olmalıdır.' });
    }

    db.prepare(`
      UPDATE Teams
      SET Name = ?, Description = ?, IconColor = ?
      WHERE Id = ? AND OrganizationId = ?
    `).run(name, description, iconColor, id, orgId);

    const updated = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(id, orgId);
    return sendJson(req, res, 200, normalizeTeam(updated));
  }

  // ----------------------------------------------------
  // SPRINTS ENDPOINTS (Strictly scoped to OrganizationId)
  // ----------------------------------------------------

  const teamSprintsMatch = pathname.match(/^\/api\/teams\/(\d+)\/sprints$/);
  if (req.method === 'GET' && teamSprintsMatch) {
    const teamId = parseInt(teamSprintsMatch[1], 10);
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu ekibin sprintlerini görüntüleme yetkiniz yok.' });
    }
    const rows = db.prepare('SELECT * FROM Sprints WHERE TeamId = ? AND OrganizationId = ? ORDER BY IsClosed ASC, IsActive DESC, StartDate DESC').all(teamId, orgId);
    return sendJson(req, res, 200, rows.map(normalizeSprint));
  }

  if (req.method === 'POST' && pathname === '/api/sprints') {
    const body = await parseBody(req);
    const teamId = parseInt(body.teamId, 10);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const startDate = typeof body.startDate === 'string' && body.startDate ? body.startDate : new Date().toISOString();
    const startMs = Date.parse(startDate);
    const defaultEndDate = new Date((Number.isNaN(startMs) ? Date.now() : startMs) + 14 * 24 * 3600 * 1000).toISOString();
    const endDate = typeof body.endDate === 'string' && body.endDate ? body.endDate : defaultEndDate;
    const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : 1;

    if (!teamId || !name) {
      return sendJson(req, res, 400, { message: 'Takım ID ve Sprint adı zorunludur.' });
    }

    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu ekip için sprint oluşturma yetkiniz yok.' });
    }
    if (currentUser.role === 'Member' && !currentUser.permissions.canCreateSprint) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        teamId,
        action: 'ACCESS_DENIED',
        targetType: 'Sprint',
        details: `${currentUser.username} sprint oluşturma izni olmadan deneme yaptı.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: 'Sprint oluşturma yetkiniz bulunmuyor (CanCreateSprint izni gerekli).' });
    }

    const result = db.prepare(`
      INSERT INTO Sprints (OrganizationId, TeamId, Name, StartDate, EndDate, IsActive, IsClosed, ClosedAt)
      VALUES (?, ?, ?, ?, ?, ?, 0, NULL)
    `).run(orgId, teamId, name, startDate, endDate, isActive);

    const createdId = Number(result.lastInsertRowid);
    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId,
      action: 'SPRINT_CREATED',
      targetType: 'Sprint',
      targetId: createdId,
      details: `${name} sprinti oluşturuldu.`,
      ipAddress: clientIp,
    });

    const created = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(createdId, orgId);
    return sendJson(req, res, 201, normalizeSprint(created));
  }

  const sprintCloseMatch = pathname.match(/^\/api\/sprints\/(\d+)\/close$/);
  if (req.method === 'POST' && sprintCloseMatch) {
    const sprintId = parseInt(sprintCloseMatch[1], 10);
    const sprint = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(sprintId, orgId);
    if (!sprint) {
      return sendJson(req, res, 404, { message: `ID'si ${sprintId} olan sprint bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(sprint.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu sprinti kapatma yetkiniz yok.' });
    }
    if (currentUser.role === 'Member' && !currentUser.permissions.canCreateSprint) {
      return sendJson(req, res, 403, { message: 'Sprint kapatma yetkiniz bulunmuyor (CanCreateSprint izni gerekli).' });
    }
    if (sprint.IsClosed) {
      return sendJson(req, res, 400, { message: 'Bu sprint zaten kapatılmış.' });
    }

    const body = await parseBody(req);
    const rawTarget = body.targetSprintId !== undefined ? body.targetSprintId : body.rolloverTargetSprintId;
    let targetSprintId = null;

    if (rawTarget !== null && rawTarget !== undefined && rawTarget !== '') {
      const parsedTarget = parseInt(rawTarget, 10);
      if (!parsedTarget || parsedTarget === sprintId) {
        return sendJson(req, res, 400, { message: 'Geçerli bir hedef açık sprint seçiniz.' });
      }
      const targetSprint = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(parsedTarget, orgId);
      if (!targetSprint || targetSprint.TeamId !== sprint.TeamId || targetSprint.IsClosed) {
        return sendJson(req, res, 400, { message: 'Hedef sprint aynı ekibe ait açık bir sprint olmalıdır.' });
      }
      targetSprintId = parsedTarget;
    }

    let movedCount = 0;
    db.exec('BEGIN TRANSACTION;');
    try {
      const itemsToMove = db.prepare(`
        SELECT Id, SprintId FROM WorkItems
        WHERE SprintId = ? AND OrganizationId = ? AND Status != 'Closed'
      `).all(sprintId, orgId);

      const moveResult = db.prepare(`
        UPDATE WorkItems
        SET SprintId = ?
        WHERE SprintId = ? AND OrganizationId = ? AND Status != 'Closed'
      `).run(targetSprintId, sprintId, orgId);
      movedCount = Number(moveResult.changes || 0);

      const oldSprintLabel = sprint.Name || `Sprint #${sprintId}`;
      const newSprintLabel = getSprintDisplayLabel(targetSprintId, orgId);
      for (const it of itemsToMove) {
        recordActivity(it.Id, 'Updated', 'SprintId', oldSprintLabel, newSprintLabel);
      }

      db.prepare(`
        UPDATE Sprints
        SET IsClosed = 1, IsActive = 0, ClosedAt = datetime('now')
        WHERE Id = ? AND OrganizationId = ?
      `).run(sprintId, orgId);

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: sprint.TeamId,
      action: 'SPRINT_CLOSED',
      targetType: 'Sprint',
      targetId: sprintId,
      details: `${sprint.Name} kapatıldı; ${movedCount} öğe devredildi.`,
      ipAddress: clientIp,
    });

    const updatedSprint = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(sprintId, orgId);
    return sendJson(req, res, 200, {
      sprint: normalizeSprint(updatedSprint),
      movedCount,
      targetSprintId,
    });
  }

  const sprintReopenMatch = pathname.match(/^\/api\/sprints\/(\d+)\/reopen$/);
  if (req.method === 'POST' && sprintReopenMatch) {
    const sprintId = parseInt(sprintReopenMatch[1], 10);
    const sprint = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(sprintId, orgId);
    if (!sprint) {
      return sendJson(req, res, 404, { message: `ID'si ${sprintId} olan sprint bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(sprint.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu sprinti yeniden açma yetkiniz yok.' });
    }
    if (currentUser.role === 'Member' && !currentUser.permissions.canCreateSprint) {
      return sendJson(req, res, 403, { message: 'Sprint yeniden açma yetkiniz bulunmuyor (CanCreateSprint izni gerekli).' });
    }
    if (!sprint.IsClosed) {
      return sendJson(req, res, 400, { message: 'Bu sprint zaten açık durumda.' });
    }

    db.prepare(`
      UPDATE Sprints
      SET IsClosed = 0, IsActive = 1, ClosedAt = NULL
      WHERE Id = ? AND OrganizationId = ?
    `).run(sprintId, orgId);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: sprint.TeamId,
      action: 'SPRINT_REOPENED',
      targetType: 'Sprint',
      targetId: sprintId,
      details: `${sprint.Name} yeniden açıldı.`,
      ipAddress: clientIp,
    });

    const updatedSprint = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(sprintId, orgId);
    return sendJson(req, res, 200, normalizeSprint(updatedSprint));
  }

  // ----------------------------------------------------
  // WORKITEMS ENDPOINTS (Strictly scoped to OrganizationId)
  // ----------------------------------------------------

  const teamWorkItemsMatch = pathname.match(/^\/api\/teams\/(\d+)\/workitems$/);
  if (req.method === 'GET' && teamWorkItemsMatch) {
    const teamId = parseInt(teamWorkItemsMatch[1], 10);
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu ekibin iş öğelerini görüntüleme yetkiniz yok.' });
    }
    const rows = db.prepare('SELECT * FROM WorkItems WHERE TeamId = ? AND OrganizationId = ? ORDER BY CreatedAt ASC').all(teamId, orgId);
    return sendJson(req, res, 200, rows.map(normalizeWorkItem));
  }

  const workItemIdMatch = pathname.match(/^\/api\/workitems\/(\d+)$/);
  if (req.method === 'GET' && workItemIdMatch) {
    const id = parseInt(workItemIdMatch[1], 10);
    const row = db.prepare('SELECT * FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(id, orgId);
    if (!row) {
      return sendJson(req, res, 404, { message: `ID'si ${id} olan iş öğesi bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(row.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu iş öğesini görüntüleme yetkiniz yok.' });
    }
    const children = db.prepare('SELECT * FROM WorkItems WHERE ParentId = ? AND OrganizationId = ? ORDER BY CreatedAt ASC').all(id, orgId);
    return sendJson(req, res, 200, {
      ...normalizeWorkItem(row),
      children: children.map(normalizeWorkItem),
    });
  }

  if (req.method === 'POST' && pathname === '/api/workitems') {
    const body = await parseBody(req);
    const teamId = parseInt(body.teamId, 10);
    const type = typeof body.type === 'string' ? body.type.trim() : 'Task';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const parentId = body.parentId ? parseInt(body.parentId, 10) : null;
    const sprintId = body.sprintId ? parseInt(body.sprintId, 10) : null;
    const externalDependency = typeof body.externalDependency === 'string' && body.externalDependency.trim()
      ? body.externalDependency.trim()
      : null;
    const acceptanceCriteria = typeof body.acceptanceCriteria === 'string' && body.acceptanceCriteria.trim()
      ? body.acceptanceCriteria.trim()
      : null;

    if (!teamId || title.length < 2 || title.length > 300) {
      return sendJson(req, res, 400, { message: 'Takım ID ve 2-300 karakter arasında başlık zorunludur.' });
    }
    if (!VALID_TYPES.has(type)) {
      return sendJson(req, res, 400, { message: 'Tür sadece Epic, Feature, UserStory, Task veya Bug olabilir.' });
    }

    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu ekip adına iş öğesi oluşturma yetkiniz yok.' });
    }
    if (!canPerformWorkItemTypeAction(currentUser, type)) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        teamId,
        action: 'ACCESS_DENIED',
        targetType: 'WorkItem',
        details: `${currentUser.username}, yetkisi olmadan ${type} oluşturmaya çalıştı.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: `${type} oluşturma yetkiniz bulunmuyor.` });
    }
    if (externalDependency && currentUser.role === 'Member' && !currentUser.permissions.canManageDependencies) {
      return sendJson(req, res, 403, { message: 'Dış bağımlılık ekleme yetkiniz bulunmuyor (CanManageDependencies izni gerekli).' });
    }

    let storyPoints = null;
    let estimatedHours = null;
    if (type === 'UserStory') {
      storyPoints = parseOptionalNonNegInt(body.storyPoints);
      if (storyPoints && typeof storyPoints === 'object' && storyPoints.error) {
        return sendJson(req, res, 400, { message: storyPoints.error });
      }
      estimatedHours = parseOptionalNonNegNumber(body.estimatedHours);
      if (estimatedHours && typeof estimatedHours === 'object' && estimatedHours.error) {
        return sendJson(req, res, 400, { message: estimatedHours.error });
      }
    }
    const priority = typeof body.priority === 'string' && body.priority.trim() ? body.priority.trim() : 'Medium';
    const status = typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'New';

    if (!VALID_PRIORITIES.has(priority)) {
      return sendJson(req, res, 400, { message: 'Öncelik sadece Critical, High, Medium veya Low olabilir.' });
    }
    if (!VALID_STATUSES.has(status)) {
      return sendJson(req, res, 400, { message: 'Durum sadece New, Undone, Testing, Blocked veya Closed olabilir.' });
    }

    if (parentId !== null) {
      const parentRow = db.prepare('SELECT Id, TeamId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(parentId, orgId);
      if (!parentRow || parentRow.TeamId !== teamId) {
        return sendJson(req, res, 400, { message: `Belirtilen üst öğe (ParentId: ${parentId}) bu ekipte bulunamadı.` });
      }
    }

    if (sprintId !== null) {
      const sprintRow = db.prepare('SELECT Id, TeamId, IsClosed FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(sprintId, orgId);
      if (!sprintRow || sprintRow.TeamId !== teamId) {
        return sendJson(req, res, 400, { message: `Belirtilen Sprint (SprintId: ${sprintId}) bu ekipte bulunamadı.` });
      }
      if (sprintRow.IsClosed) {
        return sendJson(req, res, 400, { message: 'Kapatılmış bir sprinte yeni iş öğesi eklenemez.' });
      }
    }

    let assigneeUserId = null;
    if (body.assigneeUserId !== undefined && body.assigneeUserId !== null && body.assigneeUserId !== '') {
      const parsedAssignee = parseInt(body.assigneeUserId, 10);
      if (parsedAssignee) {
        const assigneeRow = db
          .prepare('SELECT Id FROM Users WHERE Id = ? AND OrganizationId = ? AND (TeamId = ? OR Role = \'Patron\') AND IsActive = 1')
          .get(parsedAssignee, orgId, teamId);
        if (!assigneeRow) {
          return sendJson(req, res, 400, { message: 'Belirtilen sorumlu kullanıcı bu ekipte veya organizasyonda bulunamadı.' });
        }
        assigneeUserId = parsedAssignee;
      }
    }

    const result = db.prepare(`
      INSERT INTO WorkItems (OrganizationId, TeamId, SprintId, ParentId, Type, Title, Description, ExternalDependency, AcceptanceCriteria, StoryPoints, EstimatedHours, Priority, Status, AssigneeUserId, CreatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(orgId, teamId, sprintId, parentId, type, title, description, externalDependency, acceptanceCriteria, storyPoints, estimatedHours, priority, status, assigneeUserId);

    const createdId = Number(result.lastInsertRowid);
    recordActivity(createdId, 'Created', 'WorkItem', null, `${type} oluşturuldu (${status}, ${priority})`);

    const created = db.prepare('SELECT * FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(createdId, orgId);
    return sendJson(req, res, 201, normalizeWorkItem(created));
  }

  if (req.method === 'PUT' && workItemIdMatch) {
    const id = parseInt(workItemIdMatch[1], 10);
    const existing = db.prepare('SELECT * FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(id, orgId);
    if (!existing) {
      return sendJson(req, res, 404, { message: `ID'si ${id} olan iş öğesi bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(existing.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu iş öğesini düzenleme yetkiniz yok.' });
    }
    if (!canPerformWorkItemTypeAction(currentUser, existing.Type)) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        teamId: existing.TeamId,
        action: 'ACCESS_DENIED',
        targetType: 'WorkItem',
        targetId: id,
        details: `${currentUser.username}, yetkisi olmadan ${existing.Type} #${id} öğesini düzenlemeye çalıştı.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: `${existing.Type} düzenleme yetkiniz bulunmuyor.` });
    }

    const body = await parseBody(req);

    if (body.externalDependency !== undefined) {
      const normalizedIncoming = typeof body.externalDependency === 'string' && body.externalDependency.trim()
        ? body.externalDependency.trim()
        : null;
      if (normalizedIncoming !== (existing.ExternalDependency || null)) {
        if (currentUser.role === 'Member' && !currentUser.permissions.canManageDependencies) {
          return sendJson(req, res, 403, { message: 'Dış bağımlılık alanını değiştirme yetkiniz yok (CanManageDependencies izni gerekli).' });
        }
      }
    }

    if (existing.SprintId) {
      const currentSprint = db.prepare('SELECT Id, IsClosed FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(existing.SprintId, orgId);
      if (currentSprint && currentSprint.IsClosed) {
        const isMovingOut = body.sprintId !== undefined && Number(body.sprintId || 0) !== existing.SprintId;
        if (!isMovingOut) {
          return sendJson(req, res, 400, { message: 'Kapatılmış sprintteki iş öğeleri salt-okunurdur. Değişiklik için sprinti yeniden açın veya öğeyi başka sprinte taşıyın.' });
        }
      }
    }

    const title = body.title !== undefined
      ? (typeof body.title === 'string' ? body.title.trim() : '')
      : existing.Title;
    const description = body.description !== undefined
      ? (typeof body.description === 'string' ? body.description.trim() : '')
      : existing.Description;
    const status = body.status !== undefined
      ? (typeof body.status === 'string' && body.status.trim() ? body.status.trim() : existing.Status)
      : existing.Status;
    const priority = body.priority !== undefined
      ? (typeof body.priority === 'string' && body.priority.trim() ? body.priority.trim() : (existing.Priority || 'Medium'))
      : (existing.Priority || 'Medium');

    if (title.length < 2 || title.length > 300) {
      return sendJson(req, res, 400, { message: 'Başlık 2 ile 300 karakter arasında olmalıdır.' });
    }
    if (!VALID_STATUSES.has(status)) {
      return sendJson(req, res, 400, { message: 'Durum sadece New, Undone, Testing, Blocked veya Closed olabilir.' });
    }
    if (!VALID_PRIORITIES.has(priority)) {
      return sendJson(req, res, 400, { message: 'Öncelik sadece Critical, High, Medium veya Low olabilir.' });
    }

    let sprintId = existing.SprintId;
    if (body.sprintId !== undefined) {
      const parsedSprint = body.sprintId ? parseInt(body.sprintId, 10) : 0;
      if (parsedSprint > 0) {
        const sprintRow = db.prepare('SELECT Id, TeamId, IsClosed FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(parsedSprint, orgId);
        if (!sprintRow || sprintRow.TeamId !== existing.TeamId) {
          return sendJson(req, res, 400, { message: `Belirtilen Sprint (ID: ${parsedSprint}) bu ekipte bulunamadı.` });
        }
        if (sprintRow.IsClosed && parsedSprint !== existing.SprintId) {
          return sendJson(req, res, 400, { message: 'Kapatılmış bir sprinte iş öğesi taşınamaz.' });
        }
        sprintId = parsedSprint;
      } else {
        sprintId = null;
      }
    }

    let parentId = existing.ParentId;
    if (body.parentId !== undefined) {
      const parsedParent = body.parentId ? parseInt(body.parentId, 10) : 0;
      if (parsedParent > 0) {
        const parentExists = db.prepare('SELECT Id, TeamId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(parsedParent, orgId);
        if (!parentExists || parentExists.TeamId !== existing.TeamId) {
          return sendJson(req, res, 400, { message: `Belirtilen üst öğe (ParentId: ${parsedParent}) bu ekipte bulunamadı.` });
        }
        parentId = parsedParent;
      } else {
        parentId = null;
      }
    }

    const externalDependency = body.externalDependency !== undefined
      ? (typeof body.externalDependency === 'string' && body.externalDependency.trim() ? body.externalDependency.trim() : null)
      : existing.ExternalDependency;
    const acceptanceCriteria = body.acceptanceCriteria !== undefined
      ? (typeof body.acceptanceCriteria === 'string' && body.acceptanceCriteria.trim() ? body.acceptanceCriteria.trim() : null)
      : existing.AcceptanceCriteria;

    let storyPoints = existing.Type === 'UserStory' ? existing.StoryPoints : null;
    if (existing.Type === 'UserStory' && body.storyPoints !== undefined) {
      const parsed = parseOptionalNonNegInt(body.storyPoints);
      if (parsed && typeof parsed === 'object' && parsed.error) {
        return sendJson(req, res, 400, { message: parsed.error });
      }
      storyPoints = parsed;
    }

    let estimatedHours = existing.Type === 'UserStory' ? existing.EstimatedHours : null;
    if (existing.Type === 'UserStory' && body.estimatedHours !== undefined) {
      const parsed = parseOptionalNonNegNumber(body.estimatedHours);
      if (parsed && typeof parsed === 'object' && parsed.error) {
        return sendJson(req, res, 400, { message: parsed.error });
      }
      estimatedHours = parsed;
    }

    let assigneeUserId = existing.AssigneeUserId !== null && existing.AssigneeUserId !== undefined ? Number(existing.AssigneeUserId) : null;
    if (body.assigneeUserId !== undefined) {
      if (body.assigneeUserId === null || body.assigneeUserId === '' || body.assigneeUserId === 0) {
        assigneeUserId = null;
      } else {
        const parsedAssignee = parseInt(body.assigneeUserId, 10);
        const assigneeRow = db
          .prepare('SELECT Id FROM Users WHERE Id = ? AND OrganizationId = ? AND (TeamId = ? OR Role = \'Patron\') AND IsActive = 1')
          .get(parsedAssignee, orgId, existing.TeamId);
        if (!assigneeRow) {
          return sendJson(req, res, 400, { message: 'Belirtilen sorumlu kullanıcı bu ekipte veya organizasyonda bulunamadı.' });
        }
        assigneeUserId = parsedAssignee;
      }
    }

    // ZORUNLU KAPATMA KİLİDİ: Çözülmemiş dış bağımlılığı olan UserStory Closed yapılamaz!
    if (existing.Type === 'UserStory' && status === 'Closed' && existing.Status !== 'Closed') {
      const unresolvedCount = getUnresolvedDependencyCount(id, orgId);
      if (unresolvedCount > 0) {
        return sendJson(req, res, 400, {
          message: `Bu User Story üzerinde henüz çözülmemiş ${unresolvedCount} adet dış bağımlılık bulunuyor. Hedef birim bağımlılığı 'Resolved' olarak işaretlemeden kapatılamaz.`,
        });
      }
    }

    db.prepare(`
      UPDATE WorkItems
      SET Title = ?, Description = ?, Status = ?, Priority = ?, SprintId = ?, ParentId = ?, ExternalDependency = ?, AcceptanceCriteria = ?, StoryPoints = ?, EstimatedHours = ?, AssigneeUserId = ?
      WHERE Id = ? AND OrganizationId = ?
    `).run(title, description, status, priority, sprintId, parentId, externalDependency, acceptanceCriteria, storyPoints, estimatedHours, assigneeUserId, id, orgId);

    if (existing.Status !== status) {
      recordActivity(id, 'Updated', 'Status', existing.Status, status);
    }
    const existingPriority = existing.Priority || 'Medium';
    if (existingPriority !== priority) {
      recordActivity(id, 'Updated', 'Priority', existingPriority, priority);
    }
    if ((existing.SprintId || null) !== (sprintId || null)) {
      recordActivity(id, 'Updated', 'SprintId', getSprintDisplayLabel(existing.SprintId, orgId), getSprintDisplayLabel(sprintId, orgId));
    }
    const oldSp = existing.StoryPoints !== null && existing.StoryPoints !== undefined ? Number(existing.StoryPoints) : null;
    if (existing.Type === 'UserStory' && oldSp !== storyPoints) {
      recordActivity(id, 'Updated', 'StoryPoints', oldSp === null ? '-' : String(oldSp), storyPoints === null ? '-' : String(storyPoints));
    }

    // Günlük Story Point takibi (yalnızca çözülmüş bağımlılık kilidinden geçen UserStory kapanışlarında)
    if (existing.Type === 'UserStory') {
      const progressOwnerId = assigneeUserId || currentUser.id;
      const pts = Number(storyPoints || existing.StoryPoints || 0);
      if (existing.Status !== 'Closed' && status === 'Closed' && pts > 0) {
        updateDailyProgress(orgId, progressOwnerId, pts);
        evaluateLowProgressForTeam(orgId, existing.TeamId);
      } else if (existing.Status === 'Closed' && status !== 'Closed' && pts > 0) {
        updateDailyProgress(orgId, assigneeUserId || currentUser.id, -pts);
      }
    }

    const updated = db.prepare('SELECT * FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(id, orgId);
    return sendJson(req, res, 200, normalizeWorkItem(updated));
  }

  // ----------------------------------------------------
  // WORK ITEM COMMENTS & ACTIVITIES (Scoped via parent WorkItem's OrganizationId)
  // ----------------------------------------------------
  const commentsMatch = pathname.match(/^\/api\/workitems\/(\d+)\/comments$/);
  if (commentsMatch && req.method === 'GET') {
    const workItemId = parseInt(commentsMatch[1], 10);
    const item = db.prepare('SELECT Id, TeamId, OrganizationId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(workItemId, orgId);
    if (!item) {
      return sendJson(req, res, 404, { message: `ID'si ${workItemId} olan iş öğesi bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(item.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu öğenin yorumlarını görüntüleme yetkiniz yok.' });
    }
    const rows = db.prepare('SELECT * FROM WorkItemComments WHERE WorkItemId = ? ORDER BY CreatedAt DESC, Id DESC').all(workItemId);
    return sendJson(req, res, 200, rows.map(normalizeComment));
  }

  if (commentsMatch && req.method === 'POST') {
    const workItemId = parseInt(commentsMatch[1], 10);
    const itemRow = db.prepare('SELECT Id, TeamId, OrganizationId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(workItemId, orgId);
    if (!itemRow) {
      return sendJson(req, res, 404, { message: `ID'si ${workItemId} olan iş öğesi bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(itemRow.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu iş öğesine yorum ekleme yetkiniz yok.' });
    }

    const body = await parseBody(req);
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const authorName = (currentUser.fullName || currentUser.username).slice(0, 120);

    if (content.length < 1 || content.length > 2000) {
      return sendJson(req, res, 400, { message: 'Yorum metni 1 ile 2000 karakter arasında olmalıdır.' });
    }

    const result = db.prepare(`
      INSERT INTO WorkItemComments (WorkItemId, AuthorName, Content, CreatedAt)
      VALUES (?, ?, ?, datetime('now'))
    `).run(workItemId, authorName, content);

    const created = db.prepare('SELECT * FROM WorkItemComments WHERE Id = ?').get(result.lastInsertRowid);
    return sendJson(req, res, 201, normalizeComment(created));
  }

  const activitiesMatch = pathname.match(/^\/api\/workitems\/(\d+)\/activities$/);
  if (activitiesMatch && req.method === 'GET') {
    const workItemId = parseInt(activitiesMatch[1], 10);
    const item = db.prepare('SELECT Id, TeamId, OrganizationId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(workItemId, orgId);
    if (!item) {
      return sendJson(req, res, 404, { message: `ID'si ${workItemId} olan iş öğesi bulunamadı.` });
    }
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(item.TeamId, orgId);
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu öğenin aktivite geçmişini görüntüleme yetkiniz yok.' });
    }
    const rows = db.prepare('SELECT * FROM WorkItemActivities WHERE WorkItemId = ? ORDER BY CreatedAt DESC, Id DESC').all(workItemId);
    return sendJson(req, res, 200, rows.map(normalizeActivity));
  }

  // ----------------------------------------------------
  // TEAM TRANSPARENCY (MEMBERS + DAILY PROGRESS STATUS)
  // ----------------------------------------------------
  const teamMembersMatch = pathname.match(/^\/api\/teams\/(\d+)\/members$/);
  if (req.method === 'GET' && teamMembersMatch) {
    const teamId = parseInt(teamMembersMatch[1], 10);
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu ekibin çalışma özetini görüntüleme yetkiniz yok.' });
    }

    evaluateLowProgressForTeam(orgId, teamId);

    const memberRows = db
      .prepare("SELECT * FROM Users WHERE OrganizationId = ? AND TeamId = ? AND IsActive = 1 ORDER BY CASE Role WHEN 'Leader' THEN 0 ELSE 1 END, FullName ASC")
      .all(orgId, teamId);

    const activeSprint = db
      .prepare('SELECT * FROM Sprints WHERE OrganizationId = ? AND TeamId = ? AND IsClosed = 0 ORDER BY IsActive DESC, StartDate DESC LIMIT 1')
      .get(orgId, teamId);

    const teamStories = db
      .prepare("SELECT * FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND Type = 'UserStory' ORDER BY CreatedAt DESC")
      .all(orgId, teamId);

    const normalizedStories = teamStories.map(normalizeWorkItem);
    const storiesByUser = new Map();
    const unassignedOpenStories = [];

    for (const s of normalizedStories) {
      if (s.assigneeUserId) {
        if (!storiesByUser.has(s.assigneeUserId)) storiesByUser.set(s.assigneeUserId, []);
        storiesByUser.get(s.assigneeUserId).push(s);
      } else if (s.status !== 'Closed') {
        unassignedOpenStories.push(s);
      }
    }

    const members = memberRows.map((m) => {
      const userStories = storiesByUser.get(m.Id) || [];
      const openStories = userStories.filter((s) => s.status !== 'Closed');
      const completedStories = userStories.filter((s) => s.status === 'Closed');
      const activeSprintPoints = activeSprint
        ? userStories
            .filter((s) => s.sprintId === activeSprint.Id)
            .reduce((sum, s) => sum + (Number(s.storyPoints) || 0), 0)
        : 0;
      const progress = evaluateLowProgressForUser(m);
      let dailyStatus = 'Hedefte';
      if (progress.hasWarning) {
        dailyStatus = 'Uyarı';
      } else if (progress.todayPoints < progress.dailyLimit) {
        dailyStatus = 'Limit Altında';
      }

      return {
        id: m.Id,
        fullName: m.FullName,
        username: m.Username,
        role: m.Role,
        dailyLimit: progress.dailyLimit,
        completedTodayPoints: progress.todayPoints,
        activeStoryCount: openStories.length,
        completedStoryCount: completedStories.length,
        activeSprintPoints,
        consecutiveBelowLimitDays: progress.consecutiveBelowDays,
        hasLowProgressWarning: progress.hasWarning,
        dailyStatus,
        openStories: openStories.map((s) => ({
          id: s.id,
          title: s.title,
          status: s.status,
          priority: s.priority,
          storyPoints: s.storyPoints,
          sprintId: s.sprintId,
          unresolvedDependencyCount: s.unresolvedDependencyCount,
        })),
      };
    });

    return sendJson(req, res, 200, {
      teamId,
      dailyDate: getIsoDateStr(),
      activeSprintName: activeSprint ? activeSprint.Name : null,
      members,
      unassignedOpenStoriesCount: unassignedOpenStories.length,
    });
  }

  // ----------------------------------------------------
  // CROSS-TEAM DEPENDENCIES (Strictly scoped to OrganizationId)
  // ----------------------------------------------------
  const teamDepsMatch = pathname.match(/^\/api\/teams\/(\d+)\/dependencies$/);
  if (req.method === 'GET' && teamDepsMatch) {
    const teamId = parseInt(teamDepsMatch[1], 10);
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    if (!canAccessTeam(currentUser, teamRow)) {
      return sendJson(req, res, 403, { message: 'Bu ekibin bağımlılıklarını görüntüleme yetkiniz yok.' });
    }

    const baseSelect = `
      SELECT d.*,
        w.Title AS SourceWorkItemTitle,
        w.Type AS SourceWorkItemType,
        w.Status AS SourceWorkItemStatus,
        st.Name AS SourceTeamName,
        st.IconColor AS SourceTeamColor,
        tt.Name AS TargetTeamName,
        tt.IconColor AS TargetTeamColor,
        ru.FullName AS ResolvedByName
      FROM WorkItemDependencies d
      INNER JOIN WorkItems w ON w.Id = d.SourceWorkItemId AND w.OrganizationId = d.OrganizationId
      INNER JOIN Teams st ON st.Id = d.SourceTeamId AND st.OrganizationId = d.OrganizationId
      INNER JOIN Teams tt ON tt.Id = d.TargetTeamId AND tt.OrganizationId = d.OrganizationId
      LEFT JOIN Users ru ON ru.Id = d.ResolvedByUserId AND ru.OrganizationId = d.OrganizationId
    `;

    const incomingRows = db
      .prepare(`${baseSelect} WHERE d.OrganizationId = ? AND d.TargetTeamId = ? ORDER BY CASE d.Status WHEN 'Pending' THEN 0 WHEN 'InProgress' THEN 1 WHEN 'Rejected' THEN 2 ELSE 3 END, d.CreatedAt DESC`)
      .all(orgId, teamId);

    const outgoingRows = db
      .prepare(`${baseSelect} WHERE d.OrganizationId = ? AND d.SourceTeamId = ? ORDER BY CASE d.Status WHEN 'Pending' THEN 0 WHEN 'InProgress' THEN 1 WHEN 'Rejected' THEN 2 ELSE 3 END, d.CreatedAt DESC`)
      .all(orgId, teamId);

    return sendJson(req, res, 200, {
      incoming: incomingRows.map(normalizeDependency),
      outgoing: outgoingRows.map(normalizeDependency),
    });
  }

  const workItemDepsMatch = pathname.match(/^\/api\/workitems\/(\d+)\/dependencies$/);
  if (req.method === 'POST' && workItemDepsMatch) {
    const workItemId = parseInt(workItemDepsMatch[1], 10);
    const item = db.prepare('SELECT * FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(workItemId, orgId);
    if (!item) {
      return sendJson(req, res, 404, { message: `ID'si ${workItemId} olan iş öğesi bulunamadı.` });
    }
    const sourceTeam = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(item.TeamId, orgId);
    if (!canAccessTeam(currentUser, sourceTeam)) {
      return sendJson(req, res, 403, { message: 'Bu iş öğesi için bağımlılık oluşturma yetkiniz yok.' });
    }
    if (currentUser.role === 'Member' && !currentUser.permissions.canManageDependencies) {
      return sendJson(req, res, 403, { message: 'Birimler arası bağımlılık ekleme yetkiniz bulunmuyor (CanManageDependencies izni gerekli).' });
    }

    const body = await parseBody(req);
    const targetTeamId = parseInt(body.targetTeamId, 10);
    const description = typeof body.description === 'string' ? body.description.trim() : '';

    if (!targetTeamId) {
      return sendJson(req, res, 400, { message: 'Hedef birim (targetTeamId) seçilmelidir.' });
    }
    if (targetTeamId === Number(item.TeamId)) {
      return sendJson(req, res, 400, { message: 'Bağımlılık aynı ekibe değil farklı bir birime tanımlanmalıdır.' });
    }
    if (description.length < 2 || description.length > 1000) {
      return sendJson(req, res, 400, { message: 'Bağımlılık açıklaması 2 ile 1000 karakter arasında olmalıdır.' });
    }

    const targetTeam = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId);
    if (!targetTeam) {
      return sendJson(req, res, 404, { message: 'Seçilen hedef birim şirketinizde bulunamadı.' });
    }

    const result = db.prepare(`
      INSERT INTO WorkItemDependencies (OrganizationId, SourceWorkItemId, SourceTeamId, TargetTeamId, Description, Status, CreatedAt)
      VALUES (?, ?, ?, ?, ?, 'Pending', datetime('now'))
    `).run(orgId, workItemId, item.TeamId, targetTeamId, description);

    const depId = Number(result.lastInsertRowid);
    recordActivity(workItemId, 'Created', 'ExternalDependency', null, `${targetTeam.Name} birimine bağımlılık eklendi: ${description.slice(0, 120)}`);

    // Hedef birimin Leader kullanıcılarına bildirim gönder
    const targetLeaders = db
      .prepare("SELECT Id FROM Users WHERE OrganizationId = ? AND TeamId = ? AND Role = 'Leader' AND IsActive = 1")
      .all(orgId, targetTeamId);
    for (const leader of targetLeaders) {
      createNotification({
        organizationId: orgId,
        userId: leader.Id,
        type: 'DependencyCreated',
        title: `Yeni Gelen Bağımlılık: ${sourceTeam.Name}`,
        message: `${sourceTeam.Name} ekibi #${item.id ?? item.Id} (${item.Title}) için biriminizden destek bekliyor: ${description.slice(0, 160)}`,
        relatedWorkItemId: workItemId,
      });
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: item.TeamId,
      action: 'DEPENDENCY_CREATED',
      targetType: 'WorkItemDependency',
      targetId: depId,
      details: `#${workItemId} için ${targetTeam.Name} birimine bağımlılık oluşturuldu.`,
      ipAddress: clientIp,
    });

    const created = getDependencyByIdWithJoins(depId, orgId);
    return sendJson(req, res, 201, {
      ...normalizeDependency(created),
      sourceWorkItemUnresolvedCount: getUnresolvedDependencyCount(workItemId, orgId),
    });
  }

  const depStatusMatch = pathname.match(/^\/api\/dependencies\/(\d+)\/status$/);
  if (req.method === 'PATCH' && depStatusMatch) {
    const depId = parseInt(depStatusMatch[1], 10);
    const dep = db.prepare('SELECT * FROM WorkItemDependencies WHERE Id = ? AND OrganizationId = ?').get(depId, orgId);
    if (!dep) {
      return sendJson(req, res, 404, { message: `ID'si ${depId} olan bağımlılık kaydı bulunamadı.` });
    }

    // ZORUNLU YETKİ & IDOR KONTROLÜ: Yalnızca Hedef Birimin Leader/yetkili üyesi veya Patron çözebilir!
    const isPatron = currentUser.role === 'Patron';
    const isTargetTeamMember = currentUser.teamId !== null && Number(currentUser.teamId) === Number(dep.TargetTeamId);
    const canResolveInTarget = isTargetTeamMember && (currentUser.role === 'Leader' || Boolean(currentUser.permissions.canManageDependencies));
    if (!isPatron && !canResolveInTarget) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'WorkItemDependency',
        targetId: depId,
        details: `${currentUser.username}, hedef birim dışında bağımlılık durumunu değiştirmeye çalıştı.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, {
        message: 'Bu bağımlılığı yalnızca hedef birimin yetkilisi veya Patron güncelleyebilir. Kaynak birim kendi bağımlılığını tek taraflı kapatamaz.',
      });
    }

    const body = await parseBody(req);
    const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';
    if (!VALID_DEPENDENCY_STATUSES.has(nextStatus)) {
      return sendJson(req, res, 400, { message: 'Bağımlılık durumu yalnızca Pending, InProgress, Resolved veya Rejected olabilir.' });
    }

    if (nextStatus === 'Resolved') {
      db.prepare(`
        UPDATE WorkItemDependencies
        SET Status = ?, ResolvedByUserId = ?, ResolvedAt = datetime('now')
        WHERE Id = ? AND OrganizationId = ?
      `).run(nextStatus, currentUser.id, depId, orgId);
    } else {
      db.prepare(`
        UPDATE WorkItemDependencies
        SET Status = ?, ResolvedByUserId = NULL, ResolvedAt = NULL
        WHERE Id = ? AND OrganizationId = ?
      `).run(nextStatus, depId, orgId);
    }

    recordActivity(dep.SourceWorkItemId, 'Updated', 'ExternalDependency', dep.Status, nextStatus);

    // Kaynak ekibin liderine ve (varsa) sorumlu kişiye bildirim
    const sourceLeaders = db
      .prepare("SELECT Id FROM Users WHERE OrganizationId = ? AND TeamId = ? AND Role = 'Leader' AND IsActive = 1")
      .all(orgId, dep.SourceTeamId);
    const sourceItem = db.prepare('SELECT Title, AssigneeUserId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(dep.SourceWorkItemId, orgId);
    const recipients = new Set(sourceLeaders.map((l) => l.Id));
    if (sourceItem && sourceItem.AssigneeUserId) recipients.add(Number(sourceItem.AssigneeUserId));
    recipients.delete(currentUser.id);

    for (const recipientId of recipients) {
      createNotification({
        organizationId: orgId,
        userId: recipientId,
        type: nextStatus === 'Resolved' ? 'DependencyResolved' : 'DependencyUpdated',
        title: nextStatus === 'Resolved' ? 'Dış Bağımlılık Çözüldü' : 'Dış Bağımlılık Güncellendi',
        message: `#${dep.SourceWorkItemId} (${sourceItem ? sourceItem.Title : ''}) için beklenen bağımlılık durumu '${nextStatus}' olarak güncellendi.`,
        relatedWorkItemId: dep.SourceWorkItemId,
      });
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId: dep.TargetTeamId,
      action: 'DEPENDENCY_STATUS_UPDATED',
      targetType: 'WorkItemDependency',
      targetId: depId,
      details: `Bağımlılık #${depId}: ${dep.Status} -> ${nextStatus}.`,
      ipAddress: clientIp,
    });

    const updated = getDependencyByIdWithJoins(depId, orgId);
    return sendJson(req, res, 200, {
      ...normalizeDependency(updated),
      sourceWorkItemUnresolvedCount: getUnresolvedDependencyCount(dep.SourceWorkItemId, orgId),
    });
  }

  // ----------------------------------------------------
  // NOTIFICATIONS ENDPOINTS (Strictly UserId + OrganizationId scoped)
  // ----------------------------------------------------
  if (req.method === 'GET' && pathname === '/api/notifications') {
    if (currentUser.teamId) {
      evaluateLowProgressForTeam(orgId, currentUser.teamId);
    }
    const rows = db
      .prepare('SELECT * FROM Notifications WHERE OrganizationId = ? AND UserId = ? ORDER BY IsRead ASC, CreatedAt DESC, Id DESC LIMIT 50')
      .all(orgId, currentUser.id);
    const unreadRow = db
      .prepare('SELECT COUNT(*) AS count FROM Notifications WHERE OrganizationId = ? AND UserId = ? AND IsRead = 0')
      .get(orgId, currentUser.id);
    return sendJson(req, res, 200, {
      items: rows.map(normalizeNotification),
      unreadCount: Number(unreadRow ? unreadRow.count : 0),
    });
  }

  if (req.method === 'PATCH' && pathname === '/api/notifications/read-all') {
    db.prepare('UPDATE Notifications SET IsRead = 1 WHERE OrganizationId = ? AND UserId = ? AND IsRead = 0').run(orgId, currentUser.id);
    return sendJson(req, res, 200, { ok: true, unreadCount: 0 });
  }

  const notifReadMatch = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (req.method === 'PATCH' && notifReadMatch) {
    const notifId = parseInt(notifReadMatch[1], 10);
    const existing = db
      .prepare('SELECT * FROM Notifications WHERE Id = ? AND OrganizationId = ? AND UserId = ?')
      .get(notifId, orgId, currentUser.id);
    if (!existing) {
      return sendJson(req, res, 404, { message: 'Bildirim bulunamadı.' });
    }
    db.prepare('UPDATE Notifications SET IsRead = 1 WHERE Id = ? AND OrganizationId = ? AND UserId = ?').run(notifId, orgId, currentUser.id);
    const updated = db.prepare('SELECT * FROM Notifications WHERE Id = ?').get(notifId);
    const unreadRow = db
      .prepare('SELECT COUNT(*) AS count FROM Notifications WHERE OrganizationId = ? AND UserId = ? AND IsRead = 0')
      .get(orgId, currentUser.id);
    return sendJson(req, res, 200, {
      ...normalizeNotification(updated),
      unreadCount: Number(unreadRow ? unreadRow.count : 0),
    });
  }

  return sendJson(req, res, 404, { message: 'Endpoint bulunamadı' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, pathname, url.searchParams);
      return;
    }

    handleStaticRequest(req, res, pathname);
  } catch (err) {
    const statusCode = err && err.statusCode ? err.statusCode : 500;
    console.error('[Server Error]:', err);
    if (!res.headersSent) {
      sendJson(req, res, statusCode, {
        message: statusCode >= 500 ? 'Sunucu hatası oluştu' : err.message,
      });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[ASHURE] Multi-Tenant SaaS Server listening at http://${HOST}:${PORT}`);
  console.log(`[Database] SQLite connected: ${DB_PATH}`);
});
