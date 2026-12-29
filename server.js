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
const {
  getPresetByKey,
  isValidCompanyType,
  normalizeDeptName,
  listPresetsForClient,
  seedOrganizationPresets,
  DEFAULT_MEMBER_PERMS,
} = require('./orgPresets');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DB_DIR = path.resolve(__dirname, 'database');
const DEFAULT_DB_PATH = path.join(DB_DIR, 'azure_clone.db');

function logEvent(level, message, meta = {}) {
  const entry = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    message,
    ...meta,
  });
  process.stdout.write(`${entry}\n`);
}

if (IS_PRODUCTION) {
  const dbConnEnv = (process.env.DATABASE_URL || process.env.ConnectionStrings__DefaultConnection || '').trim();
  if (!dbConnEnv) {
    //throw new Error('DATABASE_URL veya ConnectionStrings__DefaultConnection üretim ortamında zorunludur.');
  }
}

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

const TYPE_DISPLAY_PREFIX = {
  Epic: 'Epic',
  Feature: 'Feature',
  UserStory: 'Story',
  Task: 'Task',
  Bug: 'Bug',
};

function formatDisplayCode(type, sequenceNumber) {
  const prefix = TYPE_DISPLAY_PREFIX[type] || type || 'Item';
  return `${prefix} #${sequenceNumber}`;
}

const HTTP_PROBLEM_TITLES = {
  400: 'Geçersiz İstek',
  401: 'Kimlik Doğrulama Gerekli',
  403: 'Yetkisiz İşlem',
  404: 'Kayıt Bulunamadı',
  409: 'Kayıt Çakışması',
  413: 'İstek Boyutu Aşıldı',
  423: 'Hesap Kilitli',
  429: 'Çok Fazla İstek',
  500: 'Sunucu Hatası',
};

const DEPENDENCY_CLOSE_LOCK_MESSAGE =
  'Bu kullanıcı hikayesi, ilişkili dış birim bağımlılıkları onaylanıp tamamlanmadığı sürece kapatılamaz.';
const DEPENDENCY_FORBIDDEN_UPDATE_MESSAGE =
  'Bu bağımlılığı güncelleme yetkiniz bulunmamaktadır. İşlem yalnızca hedef birim yetkilisi veya organizasyon yöneticisi tarafından gerçekleştirilebilir.';
const DEPENDENCY_DESCRIPTION_REQUIRED_MESSAGE = 'Lütfen ihtiyaç açıklamasını giriniz.';
const DEPENDENCY_DESCRIPTION_MAX_MESSAGE = 'İhtiyaç açıklaması en fazla 1000 karakter olabilir.';

const DISALLOWED_SECRETS = new Set([
  'changeme',
  'secret',
  'default',
  'your-secret-key',
  'supersecret',
  'ashure-secret',
  'development-secret',
]);

function resolveJwtSecret() {
  const raw = (process.env.JWT_SECRET || '').trim();
  if (raw) {
    if (DISALLOWED_SECRETS.has(raw.toLowerCase()) || Buffer.byteLength(raw, 'utf8') < 32) {
      if (IS_PRODUCTION) {
       // throw new Error('JWT_SECRET üretim ortamında en az 32 byte uzunluğunda ve tahmin edilemez olmalıdır.');
      }
    } else {
      return raw;
    }
  }
  if (IS_PRODUCTION) {
    //throw new Error('JWT_SECRET ortam değişkeni üretim ortamında zorunludur (en az 32 byte).');
  }
  return crypto.randomBytes(32).toString('hex');
}

const JWT_SECRET = resolveJwtSecret();

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_DAYS = 7;
const REFRESH_COOKIE_NAME = 'ashure_refresh';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const IP_RATE_LIMIT_MAX = 15;
const IP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const REGISTER_RATE_LIMIT_MAX = 10;
const REGISTER_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const MESSAGE_SUBJECT_MAX_LEN = 200;
const MESSAGE_BODY_MAX_LEN = 5000;
const MESSAGE_RATE_LIMIT_MAX = 20;
const MESSAGE_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MESSAGE_KEY_VERSION = 1;
const MESSAGE_DECRYPT_PLACEHOLDER = '[Bu mesaj içeriği doğrulanamadı veya anahtar uyuşmazlığı nedeniyle çözülemedi.]';
const messageRateBuckets = new Map();

function resolveMessageEncryptionKey() {
  const raw = (process.env.MESSAGE_ENCRYPTION_KEY || '').trim();
  if (raw) {
    let decoded;
    try {
      decoded = Buffer.from(raw, 'base64');
    } catch {
      throw new Error('MESSAGE_ENCRYPTION_KEY geçerli bir Base64 dizesi olmalıdır.');
    }
    if (decoded.length !== 32) {
      throw new Error(`MESSAGE_ENCRYPTION_KEY tam olarak 32 byte (256-bit) olmalıdır; şu anki uzunluk: ${decoded.length} byte.`);
    }
    return { key: decoded, isEphemeral: false };
  }
  if (IS_PRODUCTION) {
    //throw new Error('MESSAGE_ENCRYPTION_KEY ortam değişkeni üretim ortamında zorunludur (Base64 kodlu 32 byte).');
  }
  logEvent('warn', 'MESSAGE_ENCRYPTION_KEY tanımlı değil; geliştirme ortamında bellek içi geçici 256-bit anahtar üretildi.');
  return { key: crypto.randomBytes(32), isEphemeral: true };
}

const MESSAGE_ENCRYPTION = resolveMessageEncryptionKey();

function encryptMessageText(plaintext, organizationId) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MESSAGE_ENCRYPTION.key, nonce);
  cipher.setAAD(Buffer.from(`org:${Number(organizationId)}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    nonce: nonce.toString('base64'),
    tag: tag.toString('base64'),
    keyVersion: MESSAGE_KEY_VERSION,
  };
}

function decryptMessageText({ ciphertext, nonce, tag }, organizationId) {
  if (!ciphertext || !nonce || !tag) {
    throw new Error('Şifreli veri veya bütünlük etiketi eksik.');
  }
  const nonceBuf = Buffer.from(String(nonce), 'base64');
  const tagBuf = Buffer.from(String(tag), 'base64');
  const dataBuf = Buffer.from(String(ciphertext), 'base64');
  if (nonceBuf.length !== 12 || tagBuf.length !== 16) {
    throw new Error('Geçersiz nonce veya authentication tag uzunluğu.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', MESSAGE_ENCRYPTION.key, nonceBuf);
  decipher.setAAD(Buffer.from(`org:${Number(organizationId)}`, 'utf8'));
  decipher.setAuthTag(tagBuf);
  const decrypted = Buffer.concat([decipher.update(dataBuf), decipher.final()]);
  return decrypted.toString('utf8');
}

function checkMessageRateLimit(userId) {
  const key = String(userId);
  const now = Date.now();
  const prev = messageRateBuckets.get(key) || [];
  const active = prev.filter((ts) => now - ts < MESSAGE_RATE_LIMIT_WINDOW_MS);
  if (active.length >= MESSAGE_RATE_LIMIT_MAX) {
    messageRateBuckets.set(key, active);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((MESSAGE_RATE_LIMIT_WINDOW_MS - (now - active[0])) / 1000)) };
  }
  active.push(now);
  messageRateBuckets.set(key, active);
  return { allowed: true, retryAfterSeconds: 0 };
}

function getUnreadMessageCounts(orgId, userId) {
  const rows = db
    .prepare(`
      SELECT Role, COUNT(*) AS cnt
      FROM MessageParticipants
      WHERE OrganizationId = ? AND UserId = ? AND IsRead = 0
      GROUP BY Role
    `)
    .all(orgId, userId);
  let inbox = 0;
  let cc = 0;
  for (const r of rows) {
    if (r.Role === 'To') inbox += Number(r.cnt || 0);
    else if (r.Role === 'Cc') cc += Number(r.cnt || 0);
  }
  return { inbox, cc, total: inbox + cc };
}

function normalizeWorkItemSlugPrefix(type) {
  return TYPE_DISPLAY_PREFIX[type] || type || 'Item';
}

function buildWorkItemMessageTag(type, sequenceNumber) {
  return `${normalizeWorkItemSlugPrefix(type)}-${sequenceNumber}`;
}

function extractMessageReferences(body, orgId) {
  const text = String(body || '');
  const usernames = new Set();
  const userMentionRe = /(?:^|[\s(,.;:!?])@([a-zA-Z0-9._-]{2,64})/g;
  let m;
  while ((m = userMentionRe.exec(text)) !== null) {
    usernames.add(m[1].toLowerCase());
  }

  const matchedUserIds = new Set();
  const matchedTagIds = new Set();
  const matchedDepartmentIds = new Set();
  const matchedRoleDefinitionIds = new Set();
  if (usernames.size > 0) {
    const placeholders = Array.from(usernames).map(() => '?').join(',');
    const uRows = db
      .prepare(`SELECT Id, Username FROM Users WHERE OrganizationId = ? AND IsActive = 1 AND LOWER(Username) IN (${placeholders})`)
      .all(orgId, ...Array.from(usernames));
    for (const u of uRows) matchedUserIds.add(Number(u.Id));

    if (tableExists(db, 'Tags')) {
      const tRows = db
        .prepare(`SELECT Id, NormalizedName FROM Tags WHERE OrganizationId = ? AND NormalizedName IN (${placeholders})`)
        .all(orgId, ...Array.from(usernames));
      for (const t of tRows) matchedTagIds.add(Number(t.Id));
    }

    if (tableExists(db, 'Departments')) {
      const slugSet = new Set(Array.from(usernames).map((s) => s.replace(/-/g, ' ')));
      const allDepts = db
        .prepare('SELECT Id, Name, NormalizedName FROM Departments WHERE OrganizationId = ? AND IsArchived = 0')
        .all(orgId);
      for (const d of allDepts) {
        const dSlug = String(d.NormalizedName || '').replace(/\s+/g, '-');
        if (usernames.has(dSlug) || slugSet.has(d.NormalizedName)) {
          matchedDepartmentIds.add(Number(d.Id));
        }
      }
    }

    if (tableExists(db, 'RoleDefinitions')) {
      const allRoles = db
        .prepare('SELECT Id, Code, Name FROM RoleDefinitions WHERE OrganizationId = ?')
        .all(orgId);
      for (const r of allRoles) {
        const codeSlug = String(r.Code || '').toLowerCase().replace(/_/g, '-');
        const nameSlug = String(r.Name || '').toLocaleLowerCase('tr-TR').replace(/[^a-z0-9ğüşöçı]+/g, '-').replace(/^-|-$/g, '');
        if (usernames.has(codeSlug) || (nameSlug && usernames.has(nameSlug))) {
          matchedRoleDefinitionIds.add(Number(r.Id));
        }
      }
    }
  }

  const workItemRefs = [];
  const wiRe = /(?:^|[\s(,.;:!?])#(Epic|Feature|UserStory|Story|Task|Bug)[-\s#](\d+)/gi;
  while ((m = wiRe.exec(text)) !== null) {
    const rawPrefix = m[1].toLowerCase();
    const seq = parseInt(m[2], 10);
    if (!Number.isInteger(seq) || seq <= 0) continue;
    const type =
      rawPrefix === 'story' || rawPrefix === 'userstory'
        ? 'UserStory'
        : rawPrefix === 'epic'
          ? 'Epic'
          : rawPrefix === 'feature'
            ? 'Feature'
            : rawPrefix === 'task'
              ? 'Task'
              : 'Bug';
    workItemRefs.push({ type, seq });
  }

  const matchedWorkItemIds = new Set();
  if (workItemRefs.length > 0) {
    const findWiStmt = db.prepare(
      'SELECT Id FROM WorkItems WHERE OrganizationId = ? AND Type = ? AND SequenceNumber = ? ORDER BY Id ASC LIMIT 1'
    );
    for (const ref of workItemRefs) {
      const row = findWiStmt.get(orgId, ref.type, ref.seq);
      if (row) matchedWorkItemIds.add(Number(row.Id));
    }
  }

  return { matchedUserIds, matchedTagIds, matchedDepartmentIds, matchedRoleDefinitionIds, matchedWorkItemIds };
}

function safeDecryptThreadSubject(threadRow, orgId, userId, req) {
  try {
    return decryptMessageText(
      {
        ciphertext: threadRow.SubjectCiphertext,
        nonce: threadRow.SubjectNonce,
        tag: threadRow.SubjectTag,
      },
      orgId
    );
  } catch {
    writeAuditLog({
      organizationId: orgId,
      userId,
      action: 'MESSAGE_DECRYPT_FAILED',
      targetType: 'MessageThread',
      targetId: threadRow.Id,
      details: `Konu başlığı şifre çözme/bütünlük doğrulama hatası (KeyVersion=${threadRow.KeyVersion})`,
      ipAddress: getClientIp(req),
    });
    return MESSAGE_DECRYPT_PLACEHOLDER;
  }
}

function safeDecryptMessageBody(msgRow, orgId, userId, req) {
  try {
    return decryptMessageText(
      {
        ciphertext: msgRow.BodyCiphertext,
        nonce: msgRow.BodyNonce,
        tag: msgRow.BodyTag,
      },
      orgId
    );
  } catch {
    writeAuditLog({
      organizationId: orgId,
      userId,
      action: 'MESSAGE_DECRYPT_FAILED',
      targetType: 'Message',
      targetId: msgRow.Id,
      details: `Mesaj içeriği şifre çözme/bütünlük doğrulama hatası (ThreadId=${msgRow.ThreadId}, KeyVersion=${msgRow.KeyVersion})`,
      ipAddress: getClientIp(req),
    });
    return { text: MESSAGE_DECRYPT_PLACEHOLDER, decryptFailed: true };
  }
}

function mapParticipantUserDto(row) {
  return {
    userId: row.UserId,
    username: row.Username,
    fullName: row.FullName,
    role: row.Role,
    teamName: row.TeamName || null,
    isRead: Boolean(row.IsRead),
    lastReadAt: row.LastReadAt || null,
  };
}

function canAccessMessageThread(threadRow, orgId, userId) {
  if (!threadRow || Number(threadRow.OrganizationId) !== Number(orgId)) return false;
  if (Number(threadRow.CreatedByUserId) === Number(userId)) return true;
  const part = db
    .prepare('SELECT Id FROM MessageParticipants WHERE OrganizationId = ? AND ThreadId = ? AND UserId = ?')
    .get(orgId, threadRow.Id, userId);
  return Boolean(part);
}


const ALLOWED_ORIGINS_FROM_ENV = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

if (IS_PRODUCTION && (ALLOWED_ORIGINS_FROM_ENV.size === 0 || ALLOWED_ORIGINS_FROM_ENV.has('*'))) {
  //throw new Error('ALLOWED_ORIGINS üretim ortamında zorunludur ve wildcard (*) içeremez.');
}

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'https://ashure.ai.studio',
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
      hl: Number(user.hierarchyLevel || (user.role === 'Patron' ? 100 : user.role === 'Leader' ? 45 : 25)),
      st: user.scopeType || (user.role === 'Patron' ? 'COMPANY' : 'TEAM'),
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
  ensureColumn(database, 'Teams', 'LeaderUserId', 'INTEGER NULL');
  ensureColumn(database, 'Sprints', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'WorkItems', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'WorkItems', 'SequenceNumber', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(database, 'Organizations', 'CompanyType', "TEXT NOT NULL DEFAULT 'software_tech'");
  ensureColumn(database, 'Organizations', 'CompanyTypeLabel', "TEXT NOT NULL DEFAULT 'Yazılım & Teknoloji'");
  ensureColumn(database, 'Users', 'OrganizationId', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'Users', 'RoleDefinitionId', 'INTEGER NULL');
  ensureColumn(database, 'Users', 'HierarchyLevel', 'INTEGER NOT NULL DEFAULT 25');
  ensureColumn(database, 'Users', 'Title', 'TEXT NULL');
  ensureColumn(database, 'Users', 'Skills', 'TEXT NULL');
  ensureColumn(database, 'Users', 'Notes', 'TEXT NULL');
  ensureColumn(database, 'Users', 'LastSeenAuditAt', 'TEXT NULL');
  ensureColumn(database, 'Users', 'ProfileCompleted', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'Users', 'Phone', 'TEXT NULL');
  ensureColumn(database, 'Users', 'Bio', 'TEXT NULL');
  ensureColumn(database, 'UserPermissions', 'CanViewSubordinateAudit', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(database, 'AuditLogs', 'OrganizationId', 'INTEGER NULL');
  ensureColumn(database, 'AuditLogs', 'ActorRole', 'TEXT NULL');
  ensureColumn(database, 'AuditLogs', 'ActorHierarchyLevel', 'INTEGER NULL');
  ensureColumn(database, 'AuditLogs', 'TargetUserId', 'INTEGER NULL');
  ensureColumn(database, 'AuditLogs', 'TargetHierarchyLevel', 'INTEGER NULL');
  ensureColumn(database, 'AuditLogs', 'TeamId', 'INTEGER NULL');
  ensureColumn(database, 'AuditLogs', 'MetadataJson', 'TEXT NULL');
  ensureColumn(database, 'Notifications', 'WindowKey', 'TEXT NULL');
  ensureColumn(database, 'MessageMentions', 'MentionedTagId', 'INTEGER NULL');
  ensureColumn(database, 'MessageMentions', 'MentionedDepartmentId', 'INTEGER NULL');
  ensureColumn(database, 'MessageMentions', 'MentionedRoleDefinitionId', 'INTEGER NULL');
  ensureColumn(database, 'DependencyRecipients', 'DepartmentId', 'INTEGER NULL');
  ensureColumn(database, 'DependencyRecipients', 'RoleDefinitionId', 'INTEGER NULL');

  // 2a. Safely allow NULL in Users.DailyLimit & Users.Email + add onboarding fields without losing existing rows
  if (tableExists(database, 'Users')) {
    const userCols = database.prepare('PRAGMA table_info("Users")').all();
    const dailyLimitCol = userCols.find((c) => c.name === 'DailyLimit');
    const emailCol = userCols.find((c) => c.name === 'Email');
    const needsUsersRebuild =
      (dailyLimitCol && Number(dailyLimitCol.notnull) === 1) ||
      (emailCol && Number(emailCol.notnull) === 1);
    if (needsUsersRebuild) {
      database.exec('PRAGMA foreign_keys = OFF;');
      database.exec('BEGIN TRANSACTION;');
      try {
        database.exec(`
          CREATE TABLE "Users_new" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_Users" PRIMARY KEY AUTOINCREMENT,
            "OrganizationId" INTEGER NOT NULL,
            "TeamId" INTEGER NULL,
            "Username" TEXT NOT NULL UNIQUE,
            "Email" TEXT NULL,
            "FullName" TEXT NOT NULL,
            "PasswordHash" TEXT NOT NULL,
            "Role" TEXT NOT NULL DEFAULT 'Member',
            "IsActive" INTEGER NOT NULL DEFAULT 1,
            "MustChangePassword" INTEGER NOT NULL DEFAULT 1,
            "ProfileCompleted" INTEGER NOT NULL DEFAULT 1,
            "Phone" TEXT NULL,
            "Bio" TEXT NULL,
            "FailedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
            "LockoutEnd" TEXT NULL,
            "DailyLimit" INTEGER NULL DEFAULT 5,
            "Title" TEXT NULL,
            "Skills" TEXT NULL,
            "Notes" TEXT NULL,
            "LastSeenAuditAt" TEXT NULL,
            "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
            CONSTRAINT "FK_Users_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_Users_Teams_TeamId" FOREIGN KEY ("TeamId") REFERENCES "Teams" ("Id") ON DELETE SET NULL
          );
        `);
        const colNames = new Set(userCols.map((c) => c.name));
        const optCol = (name, fallback = 'NULL') => (colNames.has(name) ? `"${name}"` : fallback);
        database.exec(`
          INSERT INTO "Users_new"
            ("Id", "OrganizationId", "TeamId", "Username", "Email", "FullName", "PasswordHash", "Role", "IsActive", "MustChangePassword", "ProfileCompleted", "Phone", "Bio", "FailedLoginAttempts", "LockoutEnd", "DailyLimit", "Title", "Skills", "Notes", "LastSeenAuditAt", "CreatedAt")
          SELECT
            "Id", "OrganizationId", "TeamId", "Username", "Email", "FullName", "PasswordHash", "Role", "IsActive", "MustChangePassword", ${optCol('ProfileCompleted', '1')}, ${optCol('Phone')}, ${optCol('Bio')}, "FailedLoginAttempts", "LockoutEnd", "DailyLimit", ${optCol('Title')}, ${optCol('Skills')}, ${optCol('Notes')}, ${optCol('LastSeenAuditAt')}, "CreatedAt"
          FROM "Users";
        `);
        database.exec('DROP TABLE "Users";');
        database.exec('ALTER TABLE "Users_new" RENAME TO "Users";');
        database.exec('CREATE INDEX IF NOT EXISTS "IX_Users_OrganizationId" ON "Users" ("OrganizationId");');
        database.exec('CREATE INDEX IF NOT EXISTS "IX_Users_TeamId" ON "Users" ("TeamId");');
        database.exec('CREATE UNIQUE INDEX IF NOT EXISTS "IX_Users_Email_Lower_Unique" ON "Users" (lower("Email")) WHERE "Email" IS NOT NULL;');
        database.exec('COMMIT;');
      } catch (uMigErr) {
        database.exec('ROLLBACK;');
        throw uMigErr;
      } finally {
        database.exec('PRAGMA foreign_keys = ON;');
      }
    } else {
      database.exec('CREATE UNIQUE INDEX IF NOT EXISTS "IX_Users_Email_Lower_Unique" ON "Users" (lower("Email")) WHERE "Email" IS NOT NULL;');
    }
  }

  // 2b. Safely migrate WorkItemDependencies if SourceWorkItemId/TargetTeamId is NOT NULL or tag columns missing
  if (tableExists(database, 'WorkItemDependencies')) {
    const depCols = database.prepare('PRAGMA table_info("WorkItemDependencies")').all();
    const srcWorkItemCol = depCols.find((c) => c.name === 'SourceWorkItemId');
    const targetTeamCol = depCols.find((c) => c.name === 'TargetTeamId');
    const hasSourceSprint = depCols.some((c) => c.name === 'SourceSprintId');
    const needsDepRebuild =
      !hasSourceSprint ||
      (srcWorkItemCol && Number(srcWorkItemCol.notnull) === 1) ||
      (targetTeamCol && Number(targetTeamCol.notnull) === 1);
    if (needsDepRebuild) {
      database.exec('PRAGMA foreign_keys = OFF;');
      database.exec('BEGIN TRANSACTION;');
      try {
        database.exec(`
          CREATE TABLE "WorkItemDependencies_new" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_WorkItemDependencies" PRIMARY KEY AUTOINCREMENT,
            "OrganizationId" INTEGER NOT NULL,
            "SourceWorkItemId" INTEGER NULL,
            "SourceSprintId" INTEGER NULL,
            "SourceTeamId" INTEGER NOT NULL,
            "TargetTeamId" INTEGER NULL,
            "TargetMode" TEXT NOT NULL DEFAULT 'TEAM',
            "TargetUserId" INTEGER NULL,
            "TargetTagId" INTEGER NULL,
            "BasePoints" INTEGER NOT NULL DEFAULT 2,
            "BonusPoints" INTEGER NOT NULL DEFAULT 0,
            "Description" TEXT NOT NULL,
            "Status" TEXT NOT NULL DEFAULT 'Pending',
            "ResolvedByUserId" INTEGER NULL,
            "ResolvedAt" TEXT NULL,
            "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
            CONSTRAINT "FK_WorkItemDependencies_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_WorkItemDependencies_WorkItems_SourceWorkItemId" FOREIGN KEY ("SourceWorkItemId") REFERENCES "WorkItems" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_WorkItemDependencies_Sprints_SourceSprintId" FOREIGN KEY ("SourceSprintId") REFERENCES "Sprints" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_WorkItemDependencies_Teams_SourceTeamId" FOREIGN KEY ("SourceTeamId") REFERENCES "Teams" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_WorkItemDependencies_Teams_TargetTeamId" FOREIGN KEY ("TargetTeamId") REFERENCES "Teams" ("Id") ON DELETE SET NULL,
            CONSTRAINT "FK_WorkItemDependencies_Users_TargetUserId" FOREIGN KEY ("TargetUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL,
            CONSTRAINT "FK_WorkItemDependencies_Tags_TargetTagId" FOREIGN KEY ("TargetTagId") REFERENCES "Tags" ("Id") ON DELETE SET NULL,
            CONSTRAINT "FK_WorkItemDependencies_Users_ResolvedByUserId" FOREIGN KEY ("ResolvedByUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL
          );
        `);
        const dColNames = new Set(depCols.map((c) => c.name));
        const optD = (name, fallback = 'NULL') => (dColNames.has(name) ? `"${name}"` : fallback);
        database.exec(`
          INSERT INTO "WorkItemDependencies_new"
            ("Id", "OrganizationId", "SourceWorkItemId", "SourceSprintId", "SourceTeamId", "TargetTeamId", "TargetMode", "TargetUserId", "TargetTagId", "BasePoints", "BonusPoints", "Description", "Status", "ResolvedByUserId", "ResolvedAt", "CreatedAt")
          SELECT
            "Id", "OrganizationId", "SourceWorkItemId", ${optD('SourceSprintId')}, "SourceTeamId", "TargetTeamId", ${optD('TargetMode', "'TEAM'")}, ${optD('TargetUserId')}, ${optD('TargetTagId')}, ${optD('BasePoints', '2')}, ${optD('BonusPoints', '0')}, "Description", "Status", "ResolvedByUserId", "ResolvedAt", "CreatedAt"
          FROM "WorkItemDependencies";
        `);
        database.exec('DROP TABLE "WorkItemDependencies";');
        database.exec('ALTER TABLE "WorkItemDependencies_new" RENAME TO "WorkItemDependencies";');
        database.exec('COMMIT;');
      } catch (migErr) {
        database.exec('ROLLBACK;');
        throw migErr;
      } finally {
        database.exec('PRAGMA foreign_keys = ON;');
      }
    } else {
      ensureColumn(database, 'WorkItemDependencies', 'TargetMode', "TEXT NOT NULL DEFAULT 'TEAM'");
      ensureColumn(database, 'WorkItemDependencies', 'TargetUserId', 'INTEGER NULL');
      ensureColumn(database, 'WorkItemDependencies', 'TargetTagId', 'INTEGER NULL');
      ensureColumn(database, 'WorkItemDependencies', 'TargetDepartmentId', 'INTEGER NULL');
      ensureColumn(database, 'WorkItemDependencies', 'TargetRoleDefinitionId', 'INTEGER NULL');
      ensureColumn(database, 'WorkItemDependencies', 'BasePoints', 'INTEGER NOT NULL DEFAULT 2');
      ensureColumn(database, 'WorkItemDependencies', 'BonusPoints', 'INTEGER NOT NULL DEFAULT 0');
    }
  }
  ensureColumn(database, 'WorkItemDependencies', 'TargetDepartmentId', 'INTEGER NULL');
  ensureColumn(database, 'WorkItemDependencies', 'TargetRoleDefinitionId', 'INTEGER NULL');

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

  // 3b. Backfill SequenceNumber on existing WorkItems BEFORE schema.sql creates UNIQUE index
  if (tableExists(database, 'WorkItems')) {
    const needsBackfill = database
      .prepare('SELECT COUNT(*) AS count FROM WorkItems WHERE SequenceNumber IS NULL OR SequenceNumber <= 0')
      .get();
    if (needsBackfill && needsBackfill.count > 0) {
      const allItems = database
        .prepare('SELECT Id, OrganizationId, TeamId, Type, SequenceNumber FROM WorkItems ORDER BY OrganizationId ASC, TeamId ASC, Type ASC, CreatedAt ASC, Id ASC')
        .all();
      const counters = new Map();
      const updateSeqStmt = database.prepare('UPDATE WorkItems SET SequenceNumber = ? WHERE Id = ?');
      database.exec('BEGIN TRANSACTION;');
      try {
        for (const item of allItems) {
          const key = `${item.OrganizationId}:${item.TeamId}:${item.Type}`;
          const next = (counters.get(key) || 0) + 1;
          counters.set(key, next);
          updateSeqStmt.run(next, item.Id);
        }
        database.exec('COMMIT;');
      } catch (bfErr) {
        database.exec('ROLLBACK;');
        throw bfErr;
      }
    }
  }

  // 4. Now safely execute full schema.sql (tables + OrganizationId & SequenceNumber indexes)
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

  // 6b. Ensure WorkItems seeded after step 6 also have valid SequenceNumber & sync WorkItemSequences
  const unseqAfterSeed = database
    .prepare('SELECT COUNT(*) AS count FROM WorkItems WHERE SequenceNumber IS NULL OR SequenceNumber <= 0')
    .get();
  if (unseqAfterSeed && unseqAfterSeed.count > 0) {
    const allItems = database
      .prepare('SELECT Id, OrganizationId, TeamId, Type FROM WorkItems ORDER BY OrganizationId ASC, TeamId ASC, Type ASC, CreatedAt ASC, Id ASC')
      .all();
    const counters = new Map();
    const updateSeqStmt = database.prepare('UPDATE WorkItems SET SequenceNumber = ? WHERE Id = ?');
    for (const item of allItems) {
      const key = `${item.OrganizationId}:${item.TeamId}:${item.Type}`;
      const next = (counters.get(key) || 0) + 1;
      counters.set(key, next);
      updateSeqStmt.run(next, item.Id);
    }
  }

  const maxSeqRows = database
    .prepare('SELECT OrganizationId, TeamId, Type, MAX(SequenceNumber) AS MaxSeq FROM WorkItems GROUP BY OrganizationId, TeamId, Type')
    .all();
  const upsertSeqStmt = database.prepare(`
    INSERT INTO WorkItemSequences (OrganizationId, TeamId, Type, LastNumber)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (OrganizationId, TeamId, Type)
    DO UPDATE SET LastNumber = CASE WHEN excluded.LastNumber > WorkItemSequences.LastNumber THEN excluded.LastNumber ELSE WorkItemSequences.LastNumber END
  `);
  for (const r of maxSeqRows) {
    upsertSeqStmt.run(r.OrganizationId, r.TeamId, r.Type, Number(r.MaxSeq || 0));
  }

  // 7. Idempotent backfill for TeamMembers (M:N) & Teams.LeaderUserId
  if (tableExists(database, 'TeamMembers') && tableExists(database, 'Users')) {
    const usersWithTeam = database
      .prepare('SELECT Id, OrganizationId, TeamId, Role FROM Users WHERE TeamId IS NOT NULL')
      .all();
    const insertTm = database.prepare(`
      INSERT OR IGNORE INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
      VALUES (?, ?, ?, ?, NULL, datetime('now'))
    `);
    for (const u of usersWithTeam) {
      insertTm.run(u.OrganizationId, u.TeamId, u.Id, u.Role === 'Leader' ? 'Leader' : 'Member');
    }

    const teamsMissingLeader = database
      .prepare('SELECT Id, OrganizationId FROM Teams WHERE LeaderUserId IS NULL')
      .all();
    const findLeaderStmt = database.prepare(`
      SELECT Id FROM Users
      WHERE OrganizationId = ? AND TeamId = ? AND Role = 'Leader' AND IsActive = 1
      ORDER BY CreatedAt ASC, Id ASC LIMIT 1
    `);
    const setTeamLeaderStmt = database.prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = ?');
    for (const t of teamsMissingLeader) {
      const l = findLeaderStmt.get(t.OrganizationId, t.Id);
      if (l) {
        setTeamLeaderStmt.run(l.Id, t.Id, t.OrganizationId);
      }
    }
  }

  // 8. Idempotent backfill for Departments, RoleDefinitions, Users.RoleDefinitionId & HierarchyLevel
  if (tableExists(database, 'Organizations') && tableExists(database, 'RoleDefinitions') && tableExists(database, 'Departments')) {
    const allOrgs = database.prepare('SELECT Id, CompanyType, CompanyTypeLabel FROM Organizations ORDER BY Id ASC').all();
    for (const org of allOrgs) {
      const roleCount = database.prepare('SELECT COUNT(*) AS c FROM RoleDefinitions WHERE OrganizationId = ?').get(org.Id).c;
      const deptCount = database.prepare('SELECT COUNT(*) AS c FROM Departments WHERE OrganizationId = ?').get(org.Id).c;
      const typeKey = org.CompanyType || 'software_tech';
      if (Number(roleCount) === 0 || Number(deptCount) === 0) {
        seedOrganizationPresets(database, org.Id, typeKey, { onlyMissing: true });
      }
      // Map existing users lacking RoleDefinitionId or synced HierarchyLevel
      const patronRole = database.prepare("SELECT Id, HierarchyLevel FROM RoleDefinitions WHERE OrganizationId = ? AND (IsPatron = 1 OR Code = 'PATRON') LIMIT 1").get(org.Id);
      const leaderRole = database.prepare("SELECT Id, HierarchyLevel FROM RoleDefinitions WHERE OrganizationId = ? AND Code = 'TEAM_LEADER' LIMIT 1").get(org.Id);
      const memberRole = database.prepare("SELECT Id, HierarchyLevel FROM RoleDefinitions WHERE OrganizationId = ? AND Code = 'MEMBER' LIMIT 1").get(org.Id);

      const unmappedUsers = database.prepare('SELECT Id, Role, RoleDefinitionId, HierarchyLevel FROM Users WHERE OrganizationId = ?').all(org.Id);
      const updUserRoleStmt = database.prepare('UPDATE Users SET RoleDefinitionId = ?, HierarchyLevel = ? WHERE Id = ? AND OrganizationId = ?');
      for (const u of unmappedUsers) {
        if (!u.RoleDefinitionId) {
          if (u.Role === 'Patron' && patronRole) {
            updUserRoleStmt.run(patronRole.Id, 100, u.Id, org.Id);
          } else if (u.Role === 'Leader' && leaderRole) {
            updUserRoleStmt.run(leaderRole.Id, Number(leaderRole.HierarchyLevel || 45), u.Id, org.Id);
          } else if (memberRole) {
            updUserRoleStmt.run(memberRole.Id, Number(memberRole.HierarchyLevel || 25), u.Id, org.Id);
          } else {
            const fallbackLvl = u.Role === 'Patron' ? 100 : u.Role === 'Leader' ? 45 : 25;
            database.prepare('UPDATE Users SET HierarchyLevel = ? WHERE Id = ? AND OrganizationId = ?').run(fallbackLvl, u.Id, org.Id);
          }
        } else if (u.Role === 'Patron' && Number(u.HierarchyLevel) !== 100) {
          database.prepare('UPDATE Users SET HierarchyLevel = 100 WHERE Id = ? AND OrganizationId = ?').run(u.Id, org.Id);
        }
      }
    }
  }

  database.exec(`
    CREATE INDEX IF NOT EXISTS "IX_Sprints_Org_Team" ON "Sprints" ("OrganizationId", "TeamId");
    CREATE INDEX IF NOT EXISTS "IX_WorkItems_Org_Team_Sprint_Status" ON "WorkItems" ("OrganizationId", "TeamId", "SprintId", "Status");
    CREATE INDEX IF NOT EXISTS "IX_WorkItems_Org_Team_Assignee" ON "WorkItems" ("OrganizationId", "TeamId", "AssigneeUserId");
    CREATE INDEX IF NOT EXISTS "IX_Users_Org_Team" ON "Users" ("OrganizationId", "TeamId");
    CREATE INDEX IF NOT EXISTS "IX_AuditLogs_Org_CreatedAt" ON "AuditLogs" ("OrganizationId", "CreatedAt" DESC);
    CREATE INDEX IF NOT EXISTS "IX_AuditLogs_Org_Target_CreatedAt" ON "AuditLogs" ("OrganizationId", "TargetUserId", "CreatedAt" DESC);
    CREATE INDEX IF NOT EXISTS "IX_AuditLogs_Org_ActorRole_CreatedAt" ON "AuditLogs" ("OrganizationId", "ActorRole", "CreatedAt" DESC);
    CREATE INDEX IF NOT EXISTS "IX_Users_Org_Hierarchy" ON "Users" ("OrganizationId", "HierarchyLevel" DESC);
    CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_TargetDept" ON "WorkItemDependencies" ("OrganizationId", "TargetDepartmentId");
    CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_TargetRole" ON "WorkItemDependencies" ("OrganizationId", "TargetRoleDefinitionId");
  `);

  return database;
}

const db = initDatabase();

function seedDemoWorkspace(database) {
  try {
    const org1 = database.prepare('SELECT Id, Name FROM Organizations WHERE Id = 1').get();
    if (!org1) return;

    const existingUsers = database
      .prepare('SELECT COUNT(*) AS count FROM Users WHERE OrganizationId = 1')
      .get();
    if (existingUsers && Number(existingUsers.count) > 0) return;

    const demoPassword =
      (process.env.DEMO_SEED_PASSWORD && String(process.env.DEMO_SEED_PASSWORD).trim()) ||
      'DemoAshure2026!';
    const pwHash = hashPassword(demoPassword);

    const roleByCode = new Map();
    for (const r of database
      .prepare('SELECT Id, Code, HierarchyLevel FROM RoleDefinitions WHERE OrganizationId = 1')
      .all()) {
      roleByCode.set(r.Code, r);
    }
    const patronRole = roleByCode.get('PATRON');
    const leaderRole = roleByCode.get('TEAM_LEADER');
    const seniorRole = roleByCode.get('SENIOR');
    const memberRole = roleByCode.get('MEMBER');

    const deptByName = new Map();
    for (const d of database
      .prepare('SELECT Id, Name FROM Departments WHERE OrganizationId = 1')
      .all()) {
      deptByName.set(d.Name, Number(d.Id));
    }

    const coreTeam = database
      .prepare('SELECT Id FROM Teams WHERE OrganizationId = 1 AND Name = ? LIMIT 1')
      .get('Core Yazılım Ekibi');
    const designTeam = database
      .prepare('SELECT Id FROM Teams WHERE OrganizationId = 1 AND Name = ? LIMIT 1')
      .get('Ürün ve Arayüz Tasarımı');

    if (!coreTeam) return;

    database.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      // Rename default org cleanly for demo clarity
      database
        .prepare("UPDATE Organizations SET Name = 'ASHURE Demo Teknoloji' WHERE Id = 1")
        .run();

      const insertUser = database.prepare(`
        INSERT INTO Users (
          OrganizationId, TeamId, Username, Email, FullName, PasswordHash,
          Role, RoleDefinitionId, HierarchyLevel, IsActive, MustChangePassword,
          ProfileCompleted, DailyLimit, Title, Skills, Bio, FailedLoginAttempts, CreatedAt
        )
        VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1, ?, ?, ?, ?, 0, datetime('now'))
      `);

      const patronId = Number(
        insertUser.run(
          null,
          'demo_patron',
          'patron@ashuredemo.local',
          'Deniz Kaya',
          pwHash,
          'Patron',
          patronRole ? Number(patronRole.Id) : null,
          100,
          null,
          'Kurucu & Yönetici',
          'Yönetişim, Mimari, Strateji',
          'ASHURE örnek organizasyon yöneticisi (Patron).'
        ).lastInsertRowid
      );

      const leaderId = Number(
        insertUser.run(
          Number(coreTeam.Id),
          'demo_lider',
          'lider@ashuredemo.local',
          'Kerem Aydın',
          pwHash,
          'Leader',
          leaderRole ? Number(leaderRole.Id) : null,
          leaderRole ? Number(leaderRole.HierarchyLevel) : 45,
          6,
          'Takım Lideri',
          'Backend, API, Güvenlik',
          'Core Yazılım Ekibi lideri.'
        ).lastInsertRowid
      );

      const devId = Number(
        insertUser.run(
          Number(coreTeam.Id),
          'demo_dev',
          'dev@ashuredemo.local',
          'Elif Demir',
          pwHash,
          'Member',
          seniorRole ? Number(seniorRole.Id) : memberRole ? Number(memberRole.Id) : null,
          seniorRole ? Number(seniorRole.HierarchyLevel) : 35,
          5,
          'Kıdemli Geliştirici',
          'Node.js, React, SQLite',
          'Core Yazılım Ekibi kıdemli geliştiricisi.'
        ).lastInsertRowid
      );

      const designLeaderId = designTeam
        ? Number(
            insertUser.run(
              Number(designTeam.Id),
              'demo_tasarim',
              'tasarim@ashuredemo.local',
              'Selin Arslan',
              pwHash,
              'Leader',
              leaderRole ? Number(leaderRole.Id) : null,
              leaderRole ? Number(leaderRole.HierarchyLevel) : 45,
              5,
              'Ürün Tasarım Lideri',
              'UI/UX, Tasarım Sistemi',
              'Ürün ve Arayüz Tasarımı ekibi lideri.'
            ).lastInsertRowid
          )
        : null;

      // Permissions
      const insertPerm = database.prepare(`
        INSERT OR IGNORE INTO UserPermissions (
          UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory,
          CanCreateSprint, CanManageDependencies, CanViewSubordinateAudit
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      insertPerm.run(patronId, 1, 1, 1, 1, 1, 1);
      insertPerm.run(leaderId, 1, 1, 1, 1, 1, 1);
      insertPerm.run(devId, 0, 0, 1, 0, 0, 0);
      if (designLeaderId) {
        insertPerm.run(designLeaderId, 1, 1, 1, 1, 1, 0);
      }

      // Team memberships & team leaders
      const insertMember = database.prepare(`
        INSERT OR IGNORE INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
        VALUES (1, ?, ?, ?, ?, datetime('now'))
      `);
      insertMember.run(Number(coreTeam.Id), leaderId, 'Leader', patronId);
      insertMember.run(Number(coreTeam.Id), devId, 'Member', patronId);
      database
        .prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = 1')
        .run(leaderId, Number(coreTeam.Id));

      if (designTeam && designLeaderId) {
        insertMember.run(Number(designTeam.Id), designLeaderId, 'Leader', patronId);
        database
          .prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = 1')
          .run(designLeaderId, Number(designTeam.Id));
      }

      // Departments
      const insertUserDept = database.prepare(`
        INSERT OR IGNORE INTO UserDepartments (OrganizationId, UserId, DepartmentId, IsPrimary, TitleNote, AssignedByUserId, CreatedAt)
        VALUES (1, ?, ?, 1, ?, ?, datetime('now'))
      `);
      if (deptByName.has('Yazılım Geliştirme')) {
        insertUserDept.run(patronId, deptByName.get('Yazılım Geliştirme'), 'Yönetici', patronId);
      }
      if (deptByName.has('Backend')) {
        insertUserDept.run(leaderId, deptByName.get('Backend'), 'Backend Tech Lead', patronId);
      }
      if (deptByName.has('Frontend')) {
        insertUserDept.run(devId, deptByName.get('Frontend'), 'Full-Stack Geliştirici', patronId);
      }
      if (designLeaderId && deptByName.has('UI/UX Tasarım')) {
        insertUserDept.run(designLeaderId, deptByName.get('UI/UX Tasarım'), 'Tasarım Lideri', patronId);
      }

      // Tags
      const insertTag = database.prepare(`
        INSERT OR IGNORE INTO Tags (OrganizationId, Name, NormalizedName, Color, CreatedByUserId, CreatedAt)
        VALUES (1, ?, ?, ?, ?, datetime('now'))
      `);
      const tagSpecs = [
        { name: 'Backend', norm: 'backend', color: '#0078D4' },
        { name: '3D-Secure', norm: '3d-secure', color: '#0EA5E9' },
        { name: 'UI/UX', norm: 'ui/ux', color: '#8661C5' },
      ];
      const tagIds = {};
      for (const t of tagSpecs) {
        insertTag.run(t.name, t.norm, t.color, patronId);
        const row = database
          .prepare('SELECT Id FROM Tags WHERE OrganizationId = 1 AND NormalizedName = ?')
          .get(t.norm);
        if (row) tagIds[t.norm] = Number(row.Id);
      }
      const insertUserTag = database.prepare(`
        INSERT OR IGNORE INTO UserTags (OrganizationId, UserId, TagId, AssignedByUserId, CreatedAt)
        VALUES (1, ?, ?, ?, datetime('now'))
      `);
      if (tagIds['backend']) insertUserTag.run(leaderId, tagIds['backend'], patronId);
      if (tagIds['3d-secure']) insertUserTag.run(devId, tagIds['3d-secure'], patronId);
      if (designLeaderId && tagIds['ui/ux']) insertUserTag.run(designLeaderId, tagIds['ui/ux'], patronId);

      // Enrich Core team Sprint 1 & WorkItems
      let coreSprint = database
        .prepare('SELECT Id FROM Sprints WHERE OrganizationId = 1 AND TeamId = ? AND IsActive = 1 LIMIT 1')
        .get(Number(coreTeam.Id));
      if (!coreSprint) {
        const sId = Number(
          database
            .prepare(`
              INSERT INTO Sprints (OrganizationId, TeamId, Name, StartDate, EndDate, IsActive, IsClosed)
              VALUES (1, ?, 'Sprint 1', datetime('now'), datetime('now', '+14 days'), 1, 0)
            `)
            .run(Number(coreTeam.Id)).lastInsertRowid
        );
        coreSprint = { Id: sId };
      }
      const coreSprintId = Number(coreSprint.Id);

      const coreFeature = database
        .prepare("SELECT Id FROM WorkItems WHERE OrganizationId = 1 AND TeamId = ? AND Type = 'Feature' LIMIT 1")
        .get(Number(coreTeam.Id));
      const coreStory1 = database
        .prepare("SELECT Id FROM WorkItems WHERE OrganizationId = 1 AND TeamId = ? AND Type = 'UserStory' LIMIT 1")
        .get(Number(coreTeam.Id));

      if (coreStory1) {
        database
          .prepare(`
            UPDATE WorkItems
            SET StoryPoints = 5, EstimatedHours = 12, Priority = 'High', Status = 'Testing', AssigneeUserId = ?
            WHERE Id = ?
          `)
          .run(devId, Number(coreStory1.Id));
      }

      const existingCoreTasks = database
        .prepare("SELECT Id FROM WorkItems WHERE OrganizationId = 1 AND TeamId = ? AND Type = 'Task'")
        .all(Number(coreTeam.Id));
      if (existingCoreTasks[0]) {
        database
          .prepare('UPDATE WorkItems SET AssigneeUserId = ?, StoryPoints = 2, Priority = ? WHERE Id = ?')
          .run(devId, 'High', Number(existingCoreTasks[0].Id));
      }

      let story2Id = null;
      if (coreFeature) {
        story2Id = Number(
          database
            .prepare(`
              INSERT INTO WorkItems (
                OrganizationId, TeamId, SequenceNumber, SprintId, ParentId, Type,
                Title, Description, AcceptanceCriteria, StoryPoints, EstimatedHours,
                Priority, Status, AssigneeUserId, CreatedAt
              ) VALUES (1, ?, 2, ?, ?, 'UserStory', ?, ?, ?, 4, 8, 'Medium', 'Closed', ?, datetime('now'))
            `)
            .run(
              Number(coreTeam.Id),
              coreSprintId,
              Number(coreFeature.Id),
              'Sipariş Özeti ve E-Fatura Ekranı',
              'Ödeme tamamlandıktan sonra sipariş özeti ve e-arşiv fatura bilgisinin görüntülenmesi.',
              'Kullanıcı fatura bilgilerini tek ekranda inceleyebilmeli.',
              devId
            ).lastInsertRowid
        );

        database
          .prepare(`
            INSERT INTO WorkItems (
              OrganizationId, TeamId, SequenceNumber, SprintId, ParentId, Type,
              Title, Description, AcceptanceCriteria, StoryPoints, EstimatedHours,
              Priority, Status, AssigneeUserId, CreatedAt
            ) VALUES (1, ?, 3, ?, ?, 'UserStory', ?, ?, ?, 3, 6, 'Medium', 'New', ?, datetime('now'))
          `)
          .run(
            Number(coreTeam.Id),
            coreSprintId,
            Number(coreFeature.Id),
            'Ödeme Hata Kodları ve Yeniden Deneme Akışı',
            'Bankadan dönen ret kodlarının kullanıcı dostu Türkçe mesajlara dönüştürülmesi.',
            'Hata mesajları kullanıcıyı yeni deneme adımına yönlendirmeli.',
            leaderId
          );

        database
          .prepare(`
            INSERT INTO WorkItems (
              OrganizationId, TeamId, SequenceNumber, SprintId, ParentId, Type,
              Title, Description, AcceptanceCriteria, StoryPoints, EstimatedHours,
              Priority, Status, AssigneeUserId, CreatedAt
            ) VALUES (1, ?, 1, ?, ?, 'Bug', ?, ?, ?, 2, 3, 'High', 'New', ?, datetime('now'))
          `)
          .run(
            Number(coreTeam.Id),
            coreSprintId,
            coreStory1 ? Number(coreStory1.Id) : Number(coreFeature.Id),
            'Safari Mobilde Taksit Seçim Tablosu Taşması',
            'Küçük ekranlı Safari tarayıcıda taksit tablosu sağ kenardan taşıyor.',
            '390px genişlikte yatay taşma olmadan görüntülenmeli.',
            devId
          );

        // Sync WorkItemSequences for Core team
        const upsertSeq = database.prepare(`
          INSERT INTO WorkItemSequences (OrganizationId, TeamId, Type, LastNumber)
          VALUES (1, ?, ?, ?)
          ON CONFLICT (OrganizationId, TeamId, Type)
          DO UPDATE SET LastNumber = CASE WHEN excluded.LastNumber > WorkItemSequences.LastNumber THEN excluded.LastNumber ELSE WorkItemSequences.LastNumber END
        `);
        upsertSeq.run(Number(coreTeam.Id), 'UserStory', 3);
        upsertSeq.run(Number(coreTeam.Id), 'Bug', 1);
      }

      // Add a Sprint & UserStory to Design team for cross-team transparency demo
      if (designTeam && designLeaderId) {
        const designSprintId = Number(
          database
            .prepare(`
              INSERT INTO Sprints (OrganizationId, TeamId, Name, StartDate, EndDate, IsActive, IsClosed)
              VALUES (1, ?, 'Tasarım Sprint 1', datetime('now'), datetime('now', '+14 days'), 1, 0)
            `)
            .run(Number(designTeam.Id)).lastInsertRowid
        );
        database
          .prepare(`
            INSERT INTO WorkItems (
              OrganizationId, TeamId, SequenceNumber, SprintId, ParentId, Type,
              Title, Description, AcceptanceCriteria, StoryPoints, EstimatedHours,
              Priority, Status, AssigneeUserId, CreatedAt
            ) VALUES (1, ?, 1, ?, NULL, 'UserStory', ?, ?, ?, 4, 8, 'High', 'Testing', ?, datetime('now'))
          `)
          .run(
            Number(designTeam.Id),
            designSprintId,
            '3D Secure Mobil Doğrulama Arayüzü',
            'Core Yazılım Ekibi için SMS doğrulama ve kart özeti ekran tasarımlarının hazırlanması.',
            'Figma prototipi ve responsive durum kartları onaylanmalı.',
            designLeaderId
          );
        database
          .prepare(`
            INSERT INTO WorkItemSequences (OrganizationId, TeamId, Type, LastNumber)
            VALUES (1, ?, 'UserStory', 1)
            ON CONFLICT (OrganizationId, TeamId, Type) DO UPDATE SET LastNumber = MAX(LastNumber, 1)
          `)
          .run(Number(designTeam.Id));
      }

      // Cross-team Dependency (Core -> Design Leader)
      if (coreStory1 && designTeam && designLeaderId) {
        const depId = Number(
          database
            .prepare(`
              INSERT INTO WorkItemDependencies (
                OrganizationId, SourceWorkItemId, SourceSprintId, SourceTeamId,
                TargetTeamId, TargetMode, TargetUserId, BasePoints, BonusPoints,
                Description, Status, CreatedAt
              ) VALUES (1, ?, ?, ?, ?, 'USER', ?, 2, 1, ?, 'Pending', datetime('now'))
            `)
            .run(
              Number(coreStory1.Id),
              coreSprintId,
              Number(coreTeam.Id),
              Number(designTeam.Id),
              designLeaderId,
              '3D Secure mobil SMS doğrulama ekranı son tasarım teslimi bekleniyor.'
            ).lastInsertRowid
        );
        database
          .prepare(`
            INSERT INTO DependencyRecipients (
              OrganizationId, DependencyId, UserId, RecipientStatus, AwardedPoints, CreatedAt
            ) VALUES (1, ?, ?, 'OPEN', 0, datetime('now'))
          `)
          .run(depId, designLeaderId);
      }

      // Encrypted sample message thread (AES-256-GCM using active runtime key)
      const subjEnc = encryptMessageText('Sprint 1 — 3D Secure Güvenlik Kontrolü', 1);
      const threadId = Number(
        database
          .prepare(`
            INSERT INTO MessageThreads (
              OrganizationId, SubjectCiphertext, SubjectNonce, SubjectTag,
              KeyVersion, CreatedByUserId, CreatedAt, LastMessageAt
            ) VALUES (1, ?, ?, ?, ?, ?, datetime('now', '-2 hours'), datetime('now', '-15 minutes'))
          `)
          .run(subjEnc.ciphertext, subjEnc.nonce, subjEnc.tag, subjEnc.keyVersion, leaderId)
          .lastInsertRowid
      );

      const insertPart = database.prepare(`
        INSERT INTO MessageParticipants (OrganizationId, ThreadId, UserId, Role, IsRead, LastReadAt)
        VALUES (1, ?, ?, ?, ?, datetime('now'))
      `);
      insertPart.run(threadId, leaderId, 'To', 1);
      insertPart.run(threadId, patronId, 'To', 0);
      insertPart.run(threadId, devId, 'Cc', 0);

      const body1 = encryptMessageText(
        'Merhaba, Core Yazılım Ekibi Sprint 1 kapsamında 3D Secure ödeme akışı test aşamasına geçti. Tasarım ekibinden mobil doğrulama ekranı onayı bekleniyor.',
        1
      );
      const body2 = encryptMessageText(
        'Bilgi için teşekkürler Kerem. Bağımlılıklar ekranından takip ediyorum; tasarım onayı tamamlandığında sprint kapanışını birlikte kontrol edelim.',
        1
      );
      const insertMsg = database.prepare(`
        INSERT INTO Messages (
          OrganizationId, ThreadId, SenderId, BodyCiphertext, BodyNonce, BodyTag, KeyVersion, CreatedAt
        ) VALUES (1, ?, ?, ?, ?, ?, ?, datetime('now', ?))
      `);
      insertMsg.run(threadId, leaderId, body1.ciphertext, body1.nonce, body1.tag, body1.keyVersion, '-2 hours');
      insertMsg.run(threadId, patronId, body2.ciphertext, body2.nonce, body2.tag, body2.keyVersion, '-15 minutes');

      // Welcome notification & initial AuditLog entry
      database
        .prepare(`
          INSERT INTO Notifications (OrganizationId, UserId, Type, Title, Message, RelatedWorkItemId, IsRead, CreatedAt)
          VALUES (1, ?, 'INFO', ?, ?, ?, 0, datetime('now'))
        `)
        .run(
          patronId,
          'Örnek Çalışma Alanı Hazır',
          'Core Yazılım Ekibi ve Ürün ve Arayüz Tasarımı ekipleri örnek sprint, bağımlılık ve şifreli mesajlarla oluşturuldu.',
          coreStory1 ? Number(coreStory1.Id) : null
        );

      database
        .prepare(`
          INSERT INTO AuditLogs (
            OrganizationId, UserId, ActorRole, ActorHierarchyLevel, TeamId,
            Action, TargetType, TargetId, Details, CreatedAt
          ) VALUES (1, ?, 'Patron', 100, ?, 'DEMO_SEED', 'Organization', '1', ?, datetime('now'))
        `)
        .run(
          patronId,
          Number(coreTeam.Id),
          `ASHURE Demo Teknoloji örnek ekipleri oluşturuldu${story2Id ? ' ve örnek Story #2 tamamlandı.' : '.'}`
        );

      database.exec('COMMIT;');
      logEvent('info', 'Örnek demo çalışma alanı oluşturuldu (demo_patron, demo_lider, demo_dev, demo_tasarim).');
    } catch (txErr) {
      database.exec('ROLLBACK;');
      logEvent('error', 'Örnek demo çalışma alanı oluşturulamadı.', { error: txErr.message });
    }
  } catch (err) {
    logEvent('error', 'seedDemoWorkspace hatası.', { error: err.message });
  }
}

seedDemoWorkspace(db);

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
  if (ALLOWED_ORIGINS_FROM_ENV.has(origin)) {
    return origin;
  }
  if (!IS_PRODUCTION && DEFAULT_ALLOWED_ORIGINS.has(origin)) {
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

function buildApiSecurityHeaders(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Vary': 'Origin',
  };
  if (isHttpsRequest(req) || process.env.NODE_ENV === 'production') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

function buildCorsHeaders(req) {
  const headers = {
    ...buildApiSecurityHeaders(req),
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

function sendProblem(req, res, statusCode, detail, options = {}) {
  const traceId = options.traceId || crypto.randomUUID();
  const title = options.title || HTTP_PROBLEM_TITLES[statusCode] || 'Hata';
  const type = options.type || `https://httpstatuses.com/${statusCode}`;
  const safeDetail = typeof detail === 'string' && detail.trim() ? detail.trim() : title;
  const payload = {
    type,
    title,
    status: statusCode,
    detail: safeDetail,
    message: safeDetail,
    traceId,
  };
  if (options.code) {
    payload.code = options.code;
  }
  if (options.dependency !== undefined) {
    payload.dependency = options.dependency;
  }
  res.writeHead(statusCode, {
    'Content-Type': 'application/problem+json; charset=utf-8',
    'X-Trace-Id': traceId,
    ...buildCorsHeaders(req),
    ...(options.extraHeaders || {}),
  });
  res.end(JSON.stringify(payload));
}

function sendJson(req, res, statusCode, data, extraHeaders = {}) {
  if (
    statusCode >= 400
    && data
    && typeof data === 'object'
    && !Array.isArray(data)
    && !data.traceId
  ) {
    const detail = data.detail || data.message || HTTP_PROBLEM_TITLES[statusCode] || 'İstek işlenemedi.';
    return sendProblem(req, res, statusCode, detail, {
      title: data.title,
      type: data.type,
      code: data.code,
      dependency: data.dependency,
      extraHeaders,
    });
  }
  const traceId = req._traceId || crypto.randomUUID();
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Trace-Id': traceId,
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

const AUDIT_CHANGE_ACTIONS = new Set([
  'USER_CREATED',
  'USER_CREATED_PENDING',
  'USER_ONBOARDING_COMPLETED',
  'USER_TEMP_PASSWORD_RESET',
  'USER_UPDATED',
  'USER_TAGS_UPDATED',
  'USER_ROLE_CHANGED',
  'USER_PERMISSIONS_UPDATED',
  'PERMISSIONS_UPDATED',
  'DAILY_LIMIT_UPDATED',
  'USER_STATUS_CHANGED',
  'MEMBER_TEAM_ADDED',
  'MEMBER_TEAM_REMOVED',
  'MEMBER_TEAM_TRANSFERRED',
  'LEADER_REASSIGNED',
  'DEPENDENCY_TAG_RESOLVED',
  'ORG_SETTINGS_UPDATED',
  'DEPARTMENT_CREATED',
  'DEPARTMENT_UPDATED',
  'DEPARTMENT_ARCHIVED',
  'ROLE_CREATED',
  'ROLE_UPDATED',
  'ROLE_DELETED',
  'USER_DEPARTMENTS_UPDATED',
  'PROFILE_SELF_UPDATED',
]);

const AUDIT_ASSIGNMENT_ACTIONS = new Set([
  'MEMBER_TEAM_ADDED',
  'MEMBER_TEAM_REMOVED',
  'MEMBER_TEAM_TRANSFERRED',
  'LEADER_REASSIGNED',
  'USER_DEPARTMENTS_UPDATED',
]);

const AUDIT_PROPERTY_ACTIONS = new Set([
  'USER_CREATED_PENDING',
  'USER_ONBOARDING_COMPLETED',
  'USER_TEMP_PASSWORD_RESET',
  'USER_UPDATED',
  'USER_TAGS_UPDATED',
  'USER_ROLE_CHANGED',
  'USER_PERMISSIONS_UPDATED',
  'PERMISSIONS_UPDATED',
  'DAILY_LIMIT_UPDATED',
  'USER_STATUS_CHANGED',
  'PROFILE_SELF_UPDATED',
  'ORG_SETTINGS_UPDATED',
  'DEPARTMENT_CREATED',
  'DEPARTMENT_UPDATED',
  'DEPARTMENT_ARCHIVED',
  'ROLE_CREATED',
  'ROLE_UPDATED',
  'ROLE_DELETED',
]);

const AUDIT_DEPENDENCY_ACTIONS = new Set([
  'DEPENDENCY_TAG_RESOLVED',
]);

const AUDIT_ACTION_LABELS = {
  USER_CREATED: 'Kullanıcı Oluşturuldu',
  USER_CREATED_PENDING: 'Kullanıcı Oluşturuldu (Profil Bekliyor)',
  USER_ONBOARDING_COMPLETED: 'İlk Giriş Profil Tamamlandı',
  USER_TEMP_PASSWORD_RESET: 'Geçici Şifre Sıfırlandı',
  USER_UPDATED: 'Profil & Limit Güncellendi',
  USER_TAGS_UPDATED: 'Etiket / Unvan Güncellendi',
  USER_ROLE_CHANGED: 'Rol Değiştirildi',
  USER_PERMISSIONS_UPDATED: 'Yetkiler (RBAC) Güncellendi',
  PERMISSIONS_UPDATED: 'Yetkiler (RBAC) Güncellendi',
  DAILY_LIMIT_UPDATED: 'Günlük Limit Güncellendi',
  USER_STATUS_CHANGED: 'Hesap Durumu Değişti',
  MEMBER_TEAM_ADDED: 'Ekibe Dahil Edildi',
  MEMBER_TEAM_REMOVED: 'Ekipten Çıkarıldı',
  MEMBER_TEAM_TRANSFERRED: 'Ekip Transferi Yapıldı',
  LEADER_REASSIGNED: 'Liderlik Atama / Transfer',
  DEPENDENCY_TAG_RESOLVED: 'Ortak Bağımlılık Çözüldü (+Bonus)',
  ORG_SETTINGS_UPDATED: 'Şirket Ayarları Güncellendi',
  DEPARTMENT_CREATED: 'Departman Oluşturuldu',
  DEPARTMENT_UPDATED: 'Departman Güncellendi',
  DEPARTMENT_ARCHIVED: 'Departman Arşivlendi',
  ROLE_CREATED: 'Rol Oluşturuldu',
  ROLE_UPDATED: 'Rol Güncellendi',
  ROLE_DELETED: 'Rol Silindi',
  USER_DEPARTMENTS_UPDATED: 'Departman Ataması Güncellendi',
  PROFILE_SELF_UPDATED: 'Kullanıcı Kendi Profilini Güncelledi',
};

const SENSITIVE_AUDIT_KEYS = new Set([
  'password',
  'passwordhash',
  'newpassword',
  'confirmpassword',
  'temppassword',
  'currentpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'subject',
  'body',
  'secret',
  'key',
]);

function sanitizeAuditMetadata(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const clean = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) continue;
    if (k === 'changes' && Array.isArray(v)) {
      clean.changes = v
        .filter((c) => c && typeof c === 'object' && !SENSITIVE_AUDIT_KEYS.has(String(c.field || '').toLowerCase()))
        .slice(0, 30)
        .map((c) => ({
          field: String(c.field || '').slice(0, 64),
          label: String(c.label || c.field || '').slice(0, 80),
          oldValue: c.oldValue === null || c.oldValue === undefined ? null : String(c.oldValue).slice(0, 180),
          newValue: c.newValue === null || c.newValue === undefined ? null : String(c.newValue).slice(0, 180),
        }));
    } else if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    } else if (typeof v === 'string') {
      clean[k] = v.slice(0, 220);
    }
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

function writeAuditLog({
  organizationId = null,
  userId = null,
  actorRole = null,
  actorHierarchyLevel = null,
  targetUserId = null,
  targetHierarchyLevel = null,
  teamId = null,
  action,
  targetType = null,
  targetId = null,
  details = null,
  metadata = null,
  ipAddress = null,
}) {
  try {
    let resolvedActorRole = actorRole;
    let resolvedActorLevel = actorHierarchyLevel;
    if ((!resolvedActorRole || resolvedActorLevel === null || resolvedActorLevel === undefined) && userId) {
      const actorRow = db.prepare('SELECT Role, HierarchyLevel FROM Users WHERE Id = ?').get(userId);
      if (actorRow) {
        if (!resolvedActorRole) resolvedActorRole = actorRow.Role;
        if (resolvedActorLevel === null || resolvedActorLevel === undefined) {
          resolvedActorLevel = Number(actorRow.HierarchyLevel ?? (actorRow.Role === 'Patron' ? 100 : actorRow.Role === 'Leader' ? 45 : 25));
        }
      }
    }
    let resolvedTargetLevel = targetHierarchyLevel;
    if ((resolvedTargetLevel === null || resolvedTargetLevel === undefined) && targetUserId) {
      const tRow = db.prepare('SELECT HierarchyLevel, Role FROM Users WHERE Id = ?').get(Number(targetUserId));
      if (tRow) {
        resolvedTargetLevel = Number(tRow.HierarchyLevel ?? (tRow.Role === 'Patron' ? 100 : tRow.Role === 'Leader' ? 45 : 25));
      }
    }
    const safeMeta = sanitizeAuditMetadata(metadata);
    const metaJson = safeMeta ? JSON.stringify(safeMeta).slice(0, 3500) : null;
    db.prepare(`
      INSERT INTO AuditLogs (OrganizationId, UserId, ActorRole, ActorHierarchyLevel, TargetUserId, TargetHierarchyLevel, TeamId, Action, TargetType, TargetId, Details, MetadataJson, IpAddress, CreatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(
      organizationId,
      userId,
      resolvedActorRole ? String(resolvedActorRole).slice(0, 32) : null,
      resolvedActorLevel !== null && resolvedActorLevel !== undefined ? Number(resolvedActorLevel) : null,
      targetUserId !== null && targetUserId !== undefined ? Number(targetUserId) : null,
      resolvedTargetLevel !== null && resolvedTargetLevel !== undefined ? Number(resolvedTargetLevel) : null,
      teamId,
      String(action),
      targetType ? String(targetType) : null,
      targetId !== null && targetId !== undefined ? String(targetId) : null,
      details ? String(details).slice(0, 500) : null,
      metaJson,
      ipAddress ? String(ipAddress).slice(0, 64) : null
    );
  } catch (err) {
    console.error('[AuditLog Error]:', err.message);
  }
}

function formatLimitLabel(limitVal) {
  if (limitVal === null || limitVal === undefined || limitVal === '') return 'Limit Atanmadı';
  const n = Number(limitVal);
  return Number.isFinite(n) && n > 0 ? `${n} SP` : 'Limit Atanmadı';
}

function parseNullableDailyLimit(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return { value: null };
  }
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num < 1 || num > 100) {
    return { error: 'Günlük SP limiti boş (Limit Atanmadı) veya 1 ile 100 arasında bir tam sayı olmalıdır.' };
  }
  return { value: num };
}

function getUserTeams(orgId, userId, fallbackTeamId = null) {
  const rows = db.prepare(`
    SELECT tm.TeamId, tm.RoleInTeam, tm.JoinedAt, t.Name, t.IconColor, t.LeaderUserId
    FROM TeamMembers tm
    INNER JOIN Teams t ON t.Id = tm.TeamId AND t.OrganizationId = tm.OrganizationId
    WHERE tm.OrganizationId = ? AND tm.UserId = ?
    ORDER BY t.Name ASC, t.Id ASC
  `).all(orgId, userId);

  const mapped = rows.map((r) => ({
    id: r.TeamId,
    name: r.Name,
    iconColor: r.IconColor || '#0078D4',
    roleInTeam: Number(r.LeaderUserId) === Number(userId) ? 'Leader' : (r.RoleInTeam || 'Member'),
    isLeader: Number(r.LeaderUserId) === Number(userId),
    isPrimary: fallbackTeamId !== null && Number(fallbackTeamId) === Number(r.TeamId),
    joinedAt: r.JoinedAt,
  }));

  if (mapped.length === 0 && fallbackTeamId) {
    const t = db.prepare('SELECT Id, Name, IconColor, LeaderUserId FROM Teams WHERE Id = ? AND OrganizationId = ?').get(fallbackTeamId, orgId);
    if (t) {
      mapped.push({
        id: t.Id,
        name: t.Name,
        iconColor: t.IconColor || '#0078D4',
        roleInTeam: Number(t.LeaderUserId) === Number(userId) ? 'Leader' : 'Member',
        isLeader: Number(t.LeaderUserId) === Number(userId),
        isPrimary: true,
        joinedAt: null,
      });
    }
  }
  return mapped;
}

function getLeaderManagedTeamIds(orgId, actor) {
  const set = new Set();
  if (!actor) return set;
  if (actor.role === 'Patron') {
    const all = db.prepare('SELECT Id FROM Teams WHERE OrganizationId = ?').all(orgId);
    for (const r of all) set.add(Number(r.Id));
    return set;
  }
  if (actor.role !== 'Leader') return set;
  const ledTeams = db.prepare('SELECT Id FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ?').all(orgId, actor.id);
  for (const r of ledTeams) set.add(Number(r.Id));
  const tmLed = db.prepare("SELECT TeamId FROM TeamMembers WHERE OrganizationId = ? AND UserId = ? AND RoleInTeam = 'Leader'").all(orgId, actor.id);
  for (const r of tmLed) set.add(Number(r.TeamId));
  if (actor.teamId !== null && actor.teamId !== undefined) {
    set.add(Number(actor.teamId));
  }
  return set;
}

function isUserInTeam(orgId, teamId, userId) {
  const tm = db
    .prepare('SELECT Id FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?')
    .get(orgId, teamId, userId);
  if (tm) return true;
  const u = db
    .prepare('SELECT Id FROM Users WHERE OrganizationId = ? AND Id = ? AND TeamId = ?')
    .get(orgId, userId, teamId);
  return Boolean(u);
}

function canLeaderManageMember(orgId, actor, targetRow) {
  if (!actor || !targetRow) return false;
  if (actor.role === 'Patron') return true;
  if (actor.role !== 'Leader') return false;
  if (targetRow.Role !== 'Member') return false; // Leader can NEVER edit Leader or Patron
  const managedTeams = getLeaderManagedTeamIds(orgId, actor);
  if (managedTeams.size === 0) return false;
  for (const tid of managedTeams) {
    if (isUserInTeam(orgId, tid, targetRow.Id)) return true;
  }
  return false;
}

function countUserOpenWorkItemsInTeam(orgId, teamId, userId) {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND AssigneeUserId = ? AND Status != 'Closed'")
    .get(orgId, teamId, userId);
  return Number(row ? row.c : 0);
}

function getLastModifierForUser(orgId, targetUserId) {
  const row = db.prepare(`
    SELECT a.ActorRole, a.Action, a.CreatedAt, u.FullName AS ActorFullName, u.Username AS ActorUsername
    FROM AuditLogs a
    LEFT JOIN Users u ON u.Id = a.UserId
    WHERE a.OrganizationId = ?
      AND a.TargetUserId = ?
      AND a.Action IN ('USER_UPDATED','USER_TAGS_UPDATED','USER_ROLE_CHANGED','USER_PERMISSIONS_UPDATED','PERMISSIONS_UPDATED','DAILY_LIMIT_UPDATED','USER_STATUS_CHANGED','MEMBER_TEAM_ADDED','MEMBER_TEAM_REMOVED','MEMBER_TEAM_TRANSFERRED','LEADER_REASSIGNED','USER_CREATED','USER_CREATED_PENDING','USER_ONBOARDING_COMPLETED','USER_TEMP_PASSWORD_RESET')
    ORDER BY a.CreatedAt DESC, a.Id DESC
    LIMIT 1
  `).get(orgId, targetUserId);
  if (!row) return null;
  return {
    actorName: row.ActorFullName || row.ActorUsername || 'Sistem',
    actorRole: row.ActorRole || null,
    action: row.Action,
    actionLabel: AUDIT_ACTION_LABELS[row.Action] || row.Action,
    createdAt: row.CreatedAt,
  };
}

const VALID_TAG_COLORS = new Set([
  '#0078D4', '#0F766E', '#7C3AED', '#DB2777', '#D97706', '#DC2626', '#059669', '#475569',
]);

function normalizeTagName(raw) {
  return String(raw || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, '-');
}

function normalizeTag(row) {
  if (!row) return null;
  return {
    id: Number(row.Id),
    organizationId: Number(row.OrganizationId),
    name: row.Name,
    normalizedName: row.NormalizedName,
    color: row.Color || '#0078D4',
    userCount: row.UserCount !== undefined ? Number(row.UserCount) : undefined,
    createdAt: row.CreatedAt,
  };
}

function getUserTags(orgId, userId) {
  if (!tableExists(db, 'Tags') || !tableExists(db, 'UserTags')) return [];
  const rows = db.prepare(`
    SELECT t.Id, t.OrganizationId, t.Name, t.NormalizedName, t.Color, t.CreatedAt
    FROM UserTags ut
    INNER JOIN Tags t ON t.Id = ut.TagId AND t.OrganizationId = ut.OrganizationId
    WHERE ut.OrganizationId = ? AND ut.UserId = ?
    ORDER BY t.Name ASC, t.Id ASC
  `).all(orgId, userId);
  return rows.map((r) => ({
    id: Number(r.Id),
    name: r.Name,
    normalizedName: r.NormalizedName,
    color: r.Color || '#0078D4',
  }));
}

function getUserTagsMap(orgId) {
  const map = new Map();
  if (!tableExists(db, 'Tags') || !tableExists(db, 'UserTags')) return map;
  const rows = db.prepare(`
    SELECT ut.UserId, t.Id, t.Name, t.NormalizedName, t.Color
    FROM UserTags ut
    INNER JOIN Tags t ON t.Id = ut.TagId AND t.OrganizationId = ut.OrganizationId
    WHERE ut.OrganizationId = ?
    ORDER BY t.Name ASC, t.Id ASC
  `).all(orgId);
  for (const r of rows) {
    const uid = Number(r.UserId);
    if (!map.has(uid)) map.set(uid, []);
    map.get(uid).push({
      id: Number(r.Id),
      name: r.Name,
      normalizedName: r.NormalizedName,
      color: r.Color || '#0078D4',
    });
  }
  return map;
}

function setUserTags(orgId, targetUserId, tagIds, actorUserId) {
  const cleanIds = Array.from(
    new Set((Array.isArray(tagIds) ? tagIds : []).map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0))
  );
  if (cleanIds.length > 0) {
    const ph = cleanIds.map(() => '?').join(',');
    const validRows = db
      .prepare(`SELECT Id FROM Tags WHERE OrganizationId = ? AND Id IN (${ph})`)
      .all(orgId, ...cleanIds);
    if (validRows.length !== cleanIds.length) {
      return { error: 'Seçilen etiketlerden biri şirketinizde bulunamadı.' };
    }
  }
  const oldTags = getUserTags(orgId, targetUserId);
  db.prepare('DELETE FROM UserTags WHERE OrganizationId = ? AND UserId = ?').run(orgId, targetUserId);
  const ins = db.prepare(`
    INSERT OR IGNORE INTO UserTags (OrganizationId, UserId, TagId, AssignedByUserId, CreatedAt)
    VALUES (?, ?, ?, ?, datetime('now'))
  `);
  for (const tid of cleanIds) {
    ins.run(orgId, targetUserId, tid, actorUserId ?? null);
  }
  const newTags = getUserTags(orgId, targetUserId);
  return { oldTags, newTags };
}

function getUserBonusPoints(orgId, userId) {
  if (!tableExists(db, 'PointAwards')) return 0;
  const row = db
    .prepare('SELECT COALESCE(SUM(TotalPoints), 0) AS total FROM PointAwards WHERE OrganizationId = ? AND UserId = ?')
    .get(orgId, userId);
  return Number(row ? row.total : 0);
}

function getOrgBonusPointsMap(orgId) {
  const map = new Map();
  if (!tableExists(db, 'PointAwards')) return map;
  const rows = db
    .prepare('SELECT UserId, COALESCE(SUM(TotalPoints), 0) AS total FROM PointAwards WHERE OrganizationId = ? GROUP BY UserId')
    .all(orgId);
  for (const r of rows) {
    map.set(Number(r.UserId), Number(r.total || 0));
  }
  return map;
}

function getActiveUserIdsForTags(orgId, tagIds) {
  const ids = Array.from(new Set((tagIds || []).map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0)));
  if (ids.length === 0 || !tableExists(db, 'UserTags')) return [];
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT DISTINCT u.Id
    FROM UserTags ut
    INNER JOIN Users u ON u.Id = ut.UserId AND u.OrganizationId = ut.OrganizationId
    WHERE ut.OrganizationId = ? AND u.IsActive = 1 AND ut.TagId IN (${ph})
  `).all(orgId, ...ids);
  return rows.map((r) => Number(r.Id));
}

function countUnreadLeaderChanges(orgId, patronUserId) {
  const patron = db.prepare('SELECT LastSeenAuditAt FROM Users WHERE Id = ? AND OrganizationId = ?').get(patronUserId, orgId);
  const lastSeen = patron ? patron.LastSeenAuditAt : null;
  const actionList = Array.from(AUDIT_CHANGE_ACTIONS).map((a) => `'${a}'`).join(',');
  if (lastSeen) {
    const row = db.prepare(`
      SELECT COUNT(*) AS c FROM AuditLogs
      WHERE OrganizationId = ? AND ActorRole = 'Leader' AND Action IN (${actionList}) AND CreatedAt > ?
    `).get(orgId, lastSeen);
    return Number(row ? row.c : 0);
  }
  const row = db.prepare(`
    SELECT COUNT(*) AS c FROM AuditLogs
    WHERE OrganizationId = ? AND ActorRole = 'Leader' AND Action IN (${actionList})
  `).get(orgId);
  return Number(row ? row.c : 0);
}

function getTeamMemberUsers(orgId, teamId, { activeOnly = true } = {}) {
  const activeClause = activeOnly ? 'AND u.IsActive = 1' : '';
  return db.prepare(`
    SELECT DISTINCT u.*
    FROM Users u
    LEFT JOIN TeamMembers tm ON tm.UserId = u.Id AND tm.OrganizationId = u.OrganizationId AND tm.TeamId = ?
    WHERE u.OrganizationId = ? ${activeClause}
      AND (tm.TeamId = ? OR u.TeamId = ?)
    ORDER BY CASE u.Role WHEN 'Leader' THEN 0 ELSE 1 END, u.FullName ASC
  `).all(teamId, orgId, teamId, teamId);
}

function syncUserPrimaryTeam(orgId, userId) {
  const first = db.prepare(`
    SELECT TeamId FROM TeamMembers
    WHERE OrganizationId = ? AND UserId = ?
    ORDER BY CASE RoleInTeam WHEN 'Leader' THEN 0 ELSE 1 END, JoinedAt ASC, Id ASC
    LIMIT 1
  `).get(orgId, userId);
  const nextTeamId = first ? Number(first.TeamId) : null;
  db.prepare('UPDATE Users SET TeamId = ? WHERE Id = ? AND OrganizationId = ?').run(nextTeamId, userId, orgId);
  return nextTeamId;
}

// ====================================================================
// NORMALIZERS & MULTI-TENANT AUTH/PERMISSION HELPERS
// ====================================================================

function defaultPermissionsForRole(role, level = null) {
  const effectiveLevel = level !== null && level !== undefined ? Number(level) : (role === 'Patron' ? 100 : role === 'Leader' ? 45 : 25);
  if (role === 'Patron' || effectiveLevel >= 100) {
    return {
      canCreateEpic: true,
      canCreateFeature: true,
      canCreateUserStory: true,
      canCreateSprint: true,
      canManageDependencies: true,
      canViewSubordinateAudit: true,
    };
  }
  if (role === 'Leader' || effectiveLevel >= 45) {
    return {
      canCreateEpic: true,
      canCreateFeature: true,
      canCreateUserStory: true,
      canCreateSprint: true,
      canManageDependencies: true,
      canViewSubordinateAudit: effectiveLevel >= 75,
    };
  }
  return {
    canCreateEpic: false,
    canCreateFeature: false,
    canCreateUserStory: false,
    canCreateSprint: false,
    canManageDependencies: false,
    canViewSubordinateAudit: false,
  };
}

function getUserPermissionsRow(userId, role, level = null, roleDefaultPerms = null) {
  const effectiveLevel = level !== null && level !== undefined ? Number(level) : (role === 'Patron' ? 100 : role === 'Leader' ? 45 : 25);
  if (role === 'Patron' || effectiveLevel >= 100) {
    return defaultPermissionsForRole('Patron', 100);
  }
  const perm = db.prepare('SELECT * FROM UserPermissions WHERE UserId = ?').get(userId);
  if (!perm) {
    if (roleDefaultPerms && typeof roleDefaultPerms === 'object') {
      return {
        canCreateEpic: Boolean(roleDefaultPerms.canCreateEpic),
        canCreateFeature: Boolean(roleDefaultPerms.canCreateFeature),
        canCreateUserStory: Boolean(roleDefaultPerms.canCreateUserStory),
        canCreateSprint: Boolean(roleDefaultPerms.canCreateSprint),
        canManageDependencies: Boolean(roleDefaultPerms.canManageDependencies),
        canViewSubordinateAudit: Boolean(roleDefaultPerms.canViewSubordinateAudit),
      };
    }
    return defaultPermissionsForRole(role, effectiveLevel);
  }
  if (role === 'Leader' || effectiveLevel >= 45) {
    return {
      canCreateEpic: true,
      canCreateFeature: true,
      canCreateUserStory: true,
      canCreateSprint: true,
      canManageDependencies: true,
      canViewSubordinateAudit: Boolean(perm.CanViewSubordinateAudit) || effectiveLevel >= 90,
    };
  }
  return {
    canCreateEpic: Boolean(perm.CanCreateEpic),
    canCreateFeature: Boolean(perm.CanCreateFeature),
    canCreateUserStory: Boolean(perm.CanCreateUserStory),
    canCreateSprint: Boolean(perm.CanCreateSprint),
    canManageDependencies: Boolean(perm.CanManageDependencies),
    canViewSubordinateAudit: Boolean(perm.CanViewSubordinateAudit),
  };
}

function syncLegacyRoleFromLevel(level, isPatron = false) {
  if (isPatron || Number(level) >= 100) return 'Patron';
  if (Number(level) >= 45) return 'Leader';
  return 'Member';
}

function getRoleDefinitionById(orgId, roleDefId) {
  if (!roleDefId || !tableExists(db, 'RoleDefinitions')) return null;
  return db
    .prepare('SELECT * FROM RoleDefinitions WHERE Id = ? AND OrganizationId = ?')
    .get(Number(roleDefId), Number(orgId));
}

function parseRoleDefaultPerms(row) {
  if (!row || !row.DefaultPermissionsJson) return null;
  try {
    return JSON.parse(row.DefaultPermissionsJson);
  } catch {
    return null;
  }
}

function normalizeRoleDefinition(row) {
  if (!row) return null;
  const level = Number(row.HierarchyLevel || 25);
  const scope = ['COMPANY', 'DEPARTMENT', 'TEAM'].includes(String(row.ScopeType || '').toUpperCase())
    ? String(row.ScopeType).toUpperCase()
    : 'TEAM';
  return {
    id: Number(row.Id),
    organizationId: Number(row.OrganizationId),
    name: row.Name,
    code: row.Code,
    hierarchyLevel: level,
    scopeType: scope,
    isPatron: Boolean(row.IsPatron) || level === 100,
    isProtected: Boolean(row.IsProtected) || level === 100,
    color: row.Color || '#0078D4',
    description: row.Description || '',
    defaultPermissions: parseRoleDefaultPerms(row) || defaultPermissionsForRole(syncLegacyRoleFromLevel(level, Boolean(row.IsPatron)), level),
    userCount: row.UserCount !== undefined ? Number(row.UserCount) : undefined,
    createdAt: row.CreatedAt,
  };
}

function getUserDepartments(orgId, userId) {
  if (!tableExists(db, 'Departments') || !tableExists(db, 'UserDepartments')) return [];
  const rows = db.prepare(`
    SELECT d.Id, d.Name, d.NormalizedName, d.ParentDepartmentId, d.IconName, d.Color, d.IsArchived,
           ud.IsPrimary, ud.TitleNote
    FROM UserDepartments ud
    INNER JOIN Departments d ON d.Id = ud.DepartmentId AND d.OrganizationId = ud.OrganizationId
    WHERE ud.OrganizationId = ? AND ud.UserId = ?
    ORDER BY ud.IsPrimary DESC, d.SortOrder ASC, d.Name ASC
  `).all(Number(orgId), Number(userId));
  return rows.map((r) => ({
    id: Number(r.Id),
    name: r.Name,
    normalizedName: r.NormalizedName,
    parentDepartmentId: r.ParentDepartmentId !== null && r.ParentDepartmentId !== undefined ? Number(r.ParentDepartmentId) : null,
    iconName: r.IconName || 'IconFolder',
    color: r.Color || '#0078D4',
    isArchived: Boolean(r.IsArchived),
    isPrimary: Boolean(r.IsPrimary),
    titleNote: r.TitleNote || '',
  }));
}

function getUserDepartmentsMap(orgId) {
  const map = new Map();
  if (!tableExists(db, 'Departments') || !tableExists(db, 'UserDepartments')) return map;
  const rows = db.prepare(`
    SELECT ud.UserId, ud.IsPrimary, ud.TitleNote,
           d.Id, d.Name, d.NormalizedName, d.ParentDepartmentId, d.IconName, d.Color, d.IsArchived
    FROM UserDepartments ud
    INNER JOIN Departments d ON d.Id = ud.DepartmentId AND d.OrganizationId = ud.OrganizationId
    WHERE ud.OrganizationId = ?
    ORDER BY ud.IsPrimary DESC, d.SortOrder ASC, d.Name ASC
  `).all(Number(orgId));
  for (const r of rows) {
    const uid = Number(r.UserId);
    if (!map.has(uid)) map.set(uid, []);
    map.get(uid).push({
      id: Number(r.Id),
      name: r.Name,
      normalizedName: r.NormalizedName,
      parentDepartmentId: r.ParentDepartmentId !== null && r.ParentDepartmentId !== undefined ? Number(r.ParentDepartmentId) : null,
      iconName: r.IconName || 'IconFolder',
      color: r.Color || '#0078D4',
      isArchived: Boolean(r.IsArchived),
      isPrimary: Boolean(r.IsPrimary),
      titleNote: r.TitleNote || '',
    });
  }
  return map;
}

function getDepartmentSubtreeIds(orgId, rootDeptIds) {
  const roots = Array.from(new Set((rootDeptIds || []).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)));
  if (roots.length === 0 || !tableExists(db, 'Departments')) return new Set();
  const all = db
    .prepare('SELECT Id, ParentDepartmentId FROM Departments WHERE OrganizationId = ?')
    .all(Number(orgId));
  const childrenMap = new Map();
  for (const d of all) {
    const pid = d.ParentDepartmentId !== null && d.ParentDepartmentId !== undefined ? Number(d.ParentDepartmentId) : 0;
    if (!childrenMap.has(pid)) childrenMap.set(pid, []);
    childrenMap.get(pid).push(Number(d.Id));
  }
  const result = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (result.has(cur)) continue;
    result.add(cur);
    const kids = childrenMap.get(cur) || [];
    for (const k of kids) {
      if (!result.has(k)) queue.push(k);
    }
  }
  return result;
}

function getActiveUserIdsForDepartments(orgId, deptIds, includeSubtree = true) {
  const baseIds = Array.from(new Set((deptIds || []).map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0)));
  if (baseIds.length === 0 || !tableExists(db, 'UserDepartments')) return [];
  const allIds = includeSubtree ? Array.from(getDepartmentSubtreeIds(orgId, baseIds)) : baseIds;
  if (allIds.length === 0) return [];
  const ph = allIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT DISTINCT u.Id
    FROM UserDepartments ud
    INNER JOIN Users u ON u.Id = ud.UserId AND u.OrganizationId = ud.OrganizationId
    WHERE ud.OrganizationId = ? AND u.IsActive = 1 AND ud.DepartmentId IN (${ph})
  `).all(Number(orgId), ...allIds);
  return rows.map((r) => Number(r.Id));
}

function getActiveUserIdsForRoles(orgId, roleDefIds) {
  const ids = Array.from(new Set((roleDefIds || []).map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0)));
  if (ids.length === 0) return [];
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT Id FROM Users
    WHERE OrganizationId = ? AND IsActive = 1 AND RoleDefinitionId IN (${ph})
  `).all(Number(orgId), ...ids);
  return rows.map((r) => Number(r.Id));
}

function setUserDepartments(orgId, targetUserId, deptEntries, actorUserId) {
  // Accepts array of IDs [1, 2] OR objects [{ departmentId, isPrimary, titleNote }]
  const raw = Array.isArray(deptEntries) ? deptEntries : [];
  const normalized = [];
  const seen = new Set();
  for (const entry of raw) {
    const deptId = typeof entry === 'object' && entry !== null
      ? parseInt(entry.departmentId ?? entry.id, 10)
      : parseInt(entry, 10);
    if (!Number.isInteger(deptId) || deptId <= 0 || seen.has(deptId)) continue;
    seen.add(deptId);
    normalized.push({
      departmentId: deptId,
      isPrimary: typeof entry === 'object' && entry !== null ? Boolean(entry.isPrimary) : false,
      titleNote: typeof entry === 'object' && entry !== null && typeof entry.titleNote === 'string'
        ? entry.titleNote.trim().slice(0, 120)
        : '',
    });
  }
  if (normalized.length > 0 && !normalized.some((x) => x.isPrimary)) {
    normalized[0].isPrimary = true;
  }
  if (normalized.length > 0) {
    const ph = normalized.map(() => '?').join(',');
    const valid = db
      .prepare(`SELECT Id FROM Departments WHERE OrganizationId = ? AND Id IN (${ph})`)
      .all(Number(orgId), ...normalized.map((x) => x.departmentId));
    if (valid.length !== normalized.length) {
      return { error: 'Seçilen departmanlardan biri şirketinizde bulunamadı.' };
    }
  }
  const oldDepts = getUserDepartments(orgId, targetUserId);
  db.prepare('DELETE FROM UserDepartments WHERE OrganizationId = ? AND UserId = ?').run(Number(orgId), Number(targetUserId));
  const ins = db.prepare(`
    INSERT OR IGNORE INTO UserDepartments (OrganizationId, UserId, DepartmentId, IsPrimary, TitleNote, AssignedByUserId, CreatedAt)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
  `);
  let primarySet = false;
  for (const item of normalized) {
    const isPrim = item.isPrimary && !primarySet ? 1 : 0;
    if (isPrim) primarySet = true;
    ins.run(Number(orgId), Number(targetUserId), item.departmentId, isPrim, item.titleNote || null, actorUserId ?? null);
  }
  const newDepts = getUserDepartments(orgId, targetUserId);
  return { oldDepts, newDepts };
}

function countActivePatrons(orgId) {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM Users WHERE OrganizationId = ? AND IsActive = 1 AND (Role = 'Patron' OR HierarchyLevel >= 100)")
    .get(Number(orgId));
  return Number(row ? row.c : 0);
}

function getEffectiveUserHierarchy(userOrRow, orgId = null) {
  if (!userOrRow) return { level: 0, scopeType: 'TEAM', isPatron: false, roleName: 'Üye', roleDefinitionId: null };
  const resolvedOrgId = orgId ?? userOrRow.organizationId ?? userOrRow.OrganizationId;
  const roleDefId = userOrRow.roleDefinitionId ?? userOrRow.RoleDefinitionId ?? null;
  const roleDef = roleDefId && resolvedOrgId ? getRoleDefinitionById(resolvedOrgId, roleDefId) : null;
  const legacyRole = userOrRow.role ?? userOrRow.Role ?? 'Member';
  const rawLevel = userOrRow.hierarchyLevel ?? userOrRow.HierarchyLevel;
  const level = roleDef
    ? Number(roleDef.HierarchyLevel)
    : (rawLevel !== null && rawLevel !== undefined && Number.isFinite(Number(rawLevel))
      ? Number(rawLevel)
      : (legacyRole === 'Patron' ? 100 : legacyRole === 'Leader' ? 45 : 25));
  const isPatron = legacyRole === 'Patron' || level === 100 || Boolean(roleDef && roleDef.IsPatron);
  const scopeType = isPatron
    ? 'COMPANY'
    : (roleDef && ['COMPANY', 'DEPARTMENT', 'TEAM'].includes(String(roleDef.ScopeType || '').toUpperCase())
      ? String(roleDef.ScopeType).toUpperCase()
      : (level >= 90 ? 'COMPANY' : level >= 60 ? 'DEPARTMENT' : 'TEAM'));
  return {
    level: isPatron ? 100 : level,
    scopeType,
    isPatron,
    roleName: roleDef ? roleDef.Name : (isPatron ? 'Patron' : legacyRole === 'Leader' ? 'Takım Lideri' : 'Ekip Üyesi'),
    roleColor: roleDef ? roleDef.Color : (isPatron ? '#0F172A' : legacyRole === 'Leader' ? '#7C3AED' : '#059669'),
    roleDefinitionId: roleDef ? Number(roleDef.Id) : (roleDefId ? Number(roleDefId) : null),
    roleDefaultPerms: parseRoleDefaultPerms(roleDef),
  };
}

/**
 * Central Hierarchical RBAC Gate (Backend authoritative)
 * Returns { allowed: boolean, status?: 403|404, message?: string }
 */
function canActOnTarget(actor, targetRow, action = 'manage', context = {}) {
  if (!actor || !targetRow) {
    return { allowed: false, status: 404, message: 'Kullanıcı bulunamadı.' };
  }
  const actorOrgId = Number(actor.organizationId);
  const targetOrgId = Number(targetRow.OrganizationId ?? targetRow.organizationId);
  if (actorOrgId !== targetOrgId) {
    return { allowed: false, status: 404, message: 'Kullanıcı bulunamadı.' };
  }

  const targetId = Number(targetRow.Id ?? targetRow.id);
  const isSelf = Number(actor.id) === targetId;
  const actorHier = getEffectiveUserHierarchy(actor, actorOrgId);
  const targetHier = getEffectiveUserHierarchy(targetRow, targetOrgId);

  // Patron (100) has full access within own organization (last-Patron guard checked per mutation)
  if (actorHier.isPatron || actorHier.level >= 100) {
    return { allowed: true };
  }

  // Self-profile safe edit only
  if (isSelf && action === 'self_profile') {
    return { allowed: true };
  }

  // Self-view is allowed
  if (isSelf && action === 'view') {
    return { allowed: true };
  }

  // Strict ceiling: non-Patron can NEVER manage/edit equal or higher level (including self privilege fields)
  if (actorHier.level <= targetHier.level) {
    return {
      allowed: false,
      status: 403,
      message: `Yetki hiyerarşisi sınırı: Seviye ${actorHier.level} rolü, seviye ${targetHier.level} veya üzerindeki bir kullanıcı üzerinde işlem yapamaz.`,
    };
  }

  // Minimum management level: 45 (TEAM_LEADER) and above
  if (actorHier.level < 45) {
    return {
      allowed: false,
      status: 403,
      message: 'Bu yönetim işlemini gerçekleştirme yetkiniz bulunmuyor.',
    };
  }

  // Scope verification
  if (actorHier.scopeType === 'COMPANY') {
    return { allowed: true };
  }

  if (actorHier.scopeType === 'DEPARTMENT') {
    const actorDeptIds = getUserDepartments(actorOrgId, actor.id).map((d) => d.id);
    if (actorDeptIds.length === 0) {
      return {
        allowed: false,
        status: 403,
        message: 'Departman kapsamlı yöneticinin önce bir departmana atanması gerekir.',
      };
    }
    const allowedDepts = getDepartmentSubtreeIds(actorOrgId, actorDeptIds);
    const targetDeptIds = getUserDepartments(targetOrgId, targetId).map((d) => d.id);
    const deptMatch = targetDeptIds.some((id) => allowedDepts.has(id));
    if (deptMatch) return { allowed: true };

    // Also allow if target is in one of actor's explicitly managed teams
    const managedTeams = getLeaderManagedTeamIds(actorOrgId, actor);
    for (const tid of managedTeams) {
      if (isUserInTeam(actorOrgId, tid, targetId)) return { allowed: true };
    }
    return {
      allowed: false,
      status: 403,
      message: 'Bu kullanıcı kendi departman veya alt departman kapsamınızda bulunmuyor.',
    };
  }

  // TEAM scope
  const managedTeams = getLeaderManagedTeamIds(actorOrgId, actor);
  if (context.teamId && managedTeams.has(Number(context.teamId)) && isUserInTeam(actorOrgId, Number(context.teamId), targetId)) {
    return { allowed: true };
  }
  for (const tid of managedTeams) {
    if (isUserInTeam(actorOrgId, tid, targetId)) return { allowed: true };
  }
  return {
    allowed: false,
    status: 403,
    message: 'Bu kullanıcı yönettiğiniz ekiplerden birinin üyesi değil.',
  };
}

function getManagedUserIdsForActor(actor) {
  const orgId = Number(actor.organizationId);
  const hier = getEffectiveUserHierarchy(actor, orgId);
  if (hier.isPatron || hier.level >= 100 || hier.scopeType === 'COMPANY') {
    const all = db.prepare('SELECT Id FROM Users WHERE OrganizationId = ? AND HierarchyLevel < ?').all(orgId, hier.isPatron ? 999 : hier.level);
    return new Set(all.map((r) => Number(r.Id)));
  }
  const ids = new Set();
  if (hier.scopeType === 'DEPARTMENT') {
    const actorDeptIds = getUserDepartments(orgId, actor.id).map((d) => d.id);
    if (actorDeptIds.length > 0) {
      const subtree = Array.from(getDepartmentSubtreeIds(orgId, actorDeptIds));
      if (subtree.length > 0) {
        const ph = subtree.map(() => '?').join(',');
        const rows = db.prepare(`
          SELECT DISTINCT u.Id FROM UserDepartments ud
          INNER JOIN Users u ON u.Id = ud.UserId AND u.OrganizationId = ud.OrganizationId
          WHERE ud.OrganizationId = ? AND ud.DepartmentId IN (${ph}) AND u.HierarchyLevel < ?
        `).all(orgId, ...subtree, hier.level);
        for (const r of rows) ids.add(Number(r.Id));
      }
    }
  }
  const managedTeams = Array.from(getLeaderManagedTeamIds(orgId, actor));
  if (managedTeams.length > 0) {
    const ph = managedTeams.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT DISTINCT u.Id FROM Users u
      LEFT JOIN TeamMembers tm ON tm.UserId = u.Id AND tm.OrganizationId = u.OrganizationId
      WHERE u.OrganizationId = ? AND u.HierarchyLevel < ?
        AND (tm.TeamId IN (${ph}) OR u.TeamId IN (${ph}))
    `).all(orgId, hier.level, ...managedTeams, ...managedTeams);
    for (const r of rows) ids.add(Number(r.Id));
  }
  return ids;
}

function normalizeUser(row) {
  if (!row) return null;
  const orgId = Number(row.OrganizationId);
  const orgRow = db.prepare('SELECT Id, Name, Slug, CompanyType, CompanyTypeLabel FROM Organizations WHERE Id = ?').get(orgId);
  const teamRow = row.TeamId
    ? db.prepare('SELECT Name, IconColor FROM Teams WHERE Id = ? AND OrganizationId = ?').get(row.TeamId, orgId)
    : null;
  const teams = getUserTeams(orgId, row.Id, row.TeamId ?? null);
  const leadingTeamIds = db
    .prepare('SELECT Id FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ?')
    .all(orgId, row.Id)
    .map((r) => Number(r.Id));
  const totalOpenRow = db
    .prepare("SELECT COUNT(*) AS c FROM WorkItems WHERE OrganizationId = ? AND AssigneeUserId = ? AND Status != 'Closed'")
    .get(orgId, row.Id);
  const rawLimit = row.DailyLimit;
  const dailyLimit = rawLimit === null || rawLimit === undefined || rawLimit === '' ? null : Number(rawLimit);
  const hier = getEffectiveUserHierarchy(row, orgId);
  const perms = getUserPermissionsRow(row.Id, row.Role, hier.level, hier.roleDefaultPerms);
  const departments = getUserDepartments(orgId, row.Id);
  return {
    id: row.Id,
    organizationId: orgId,
    organizationName: orgRow ? orgRow.Name : '',
    organizationSlug: orgRow ? orgRow.Slug : '',
    companyType: orgRow ? (orgRow.CompanyType || 'software_tech') : 'software_tech',
    companyTypeLabel: orgRow ? (orgRow.CompanyTypeLabel || 'Yazılım & Teknoloji') : 'Yazılım & Teknoloji',
    teamId: row.TeamId ?? (teams[0]?.id ?? null),
    teamName: teamRow ? teamRow.Name : (teams[0]?.name ?? null),
    teamIconColor: teamRow ? teamRow.IconColor : (teams[0]?.iconColor ?? null),
    teams,
    leadingTeamIds,
    departments,
    username: row.Username,
    email: row.Email || null,
    fullName: row.FullName,
    phone: row.Phone || '',
    bio: row.Bio || '',
    title: row.Title || '',
    skills: row.Skills || '',
    notes: row.Notes || '',
    role: row.Role,
    roleDefinitionId: hier.roleDefinitionId,
    roleName: hier.roleName,
    roleColor: hier.roleColor,
    hierarchyLevel: hier.level,
    scopeType: hier.scopeType,
    isPatron: hier.isPatron,
    canManageOrg: hier.isPatron || hier.level >= 100,
    canManageUsers: hier.isPatron || hier.level >= 45,
    canViewSubordinateAudit: hier.isPatron || Boolean(perms.canViewSubordinateAudit),
    isActive: Boolean(row.IsActive),
    mustChangePassword: Boolean(row.MustChangePassword),
    profileCompleted: row.ProfileCompleted === undefined || row.ProfileCompleted === null ? true : Boolean(row.ProfileCompleted),
    failedLoginAttempts: Number(row.FailedLoginAttempts || 0),
    lockoutEnd: row.LockoutEnd || null,
    dailyLimit: Number.isFinite(dailyLimit) && dailyLimit > 0 ? dailyLimit : null,
    tags: getUserTags(orgId, row.Id),
    bonusPoints: getUserBonusPoints(orgId, row.Id),
    openWorkItemsCount: Number(totalOpenRow ? totalOpenRow.c : 0),
    lastModified: getLastModifierForUser(orgId, row.Id),
    lastSeenAuditAt: row.LastSeenAuditAt || null,
    createdAt: row.CreatedAt,
    permissions: perms,
  };
}

function normalizeAuditLog(row) {
  if (!row) return null;
  let metadata = null;
  if (row.MetadataJson) {
    try {
      metadata = JSON.parse(row.MetadataJson);
    } catch {
      metadata = null;
    }
  }
  return {
    id: row.Id,
    organizationId: row.OrganizationId ?? null,
    userId: row.UserId ?? null,
    actorName: row.UserFullName || row.UserUsername || 'Sistem',
    userName: row.UserFullName || row.UserUsername || 'Sistem',
    actorRole: row.ActorRole || row.UserRole || null,
    actorHierarchyLevel: row.ActorHierarchyLevel !== null && row.ActorHierarchyLevel !== undefined ? Number(row.ActorHierarchyLevel) : null,
    userRole: row.ActorRole || row.UserRole || null,
    targetUserId: row.TargetUserId ?? null,
    targetHierarchyLevel: row.TargetHierarchyLevel !== null && row.TargetHierarchyLevel !== undefined ? Number(row.TargetHierarchyLevel) : null,
    targetName: row.TargetFullName || row.TargetUsername || null,
    teamId: row.TeamId ?? null,
    action: row.Action,
    actionLabel: AUDIT_ACTION_LABELS[row.Action] || row.Action,
    entityType: row.TargetType || null,
    entityId: row.TargetId || null,
    targetType: row.TargetType || null,
    targetId: row.TargetId || null,
    details: row.Details || '',
    metadata,
    changes: metadata && Array.isArray(metadata.changes) ? metadata.changes : [],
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
  if (!allowMustChangePassword && (user.mustChangePassword || !user.profileCompleted)) {
    sendJson(req, res, 403, {
      code: 'ONBOARDING_REQUIRED',
      message: 'Devam etmek için ilk giriş şifrenizi belirleyip profil bilgilerinizi tamamlamanız gerekiyor.',
    });
    return null;
  }
  return user;
}

function canAccessTeam(user, teamRow) {
  if (!teamRow) return false;
  if (Number(teamRow.OrganizationId) !== Number(user.organizationId)) return false;
  if (user.role === 'Patron' || user.isPatron || Number(user.hierarchyLevel || 0) >= 100) return true;
  if (user.scopeType === 'COMPANY' && Number(user.hierarchyLevel || 0) >= 75) return true;
  if (teamRow.LeaderUserId && Number(teamRow.LeaderUserId) === Number(user.id)) return true;
  if (user.teamId !== null && Number(user.teamId) === Number(teamRow.Id)) return true;
  return isUserInTeam(Number(teamRow.OrganizationId), Number(teamRow.Id), Number(user.id));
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
  const orgId = Number(row.OrganizationId);
  let leaderUserId = row.LeaderUserId !== null && row.LeaderUserId !== undefined ? Number(row.LeaderUserId) : null;
  let leaderName = null;
  if (leaderUserId) {
    const l = db.prepare('SELECT Id, FullName, Username FROM Users WHERE Id = ? AND OrganizationId = ?').get(leaderUserId, orgId);
    if (l) {
      leaderName = l.FullName || l.Username;
    } else {
      leaderUserId = null;
    }
  }
  const memberCountRow = db.prepare(`
    SELECT COUNT(DISTINCT u.Id) AS c
    FROM Users u
    LEFT JOIN TeamMembers tm ON tm.UserId = u.Id AND tm.OrganizationId = u.OrganizationId AND tm.TeamId = ?
    WHERE u.OrganizationId = ? AND u.IsActive = 1 AND (tm.TeamId = ? OR u.TeamId = ?)
  `).get(row.Id, orgId, row.Id, row.Id);
  const openCountRow = db
    .prepare("SELECT COUNT(*) AS c FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND Status != 'Closed'")
    .get(orgId, row.Id);
  return {
    id: row.Id,
    organizationId: orgId,
    name: row.Name,
    description: row.Description || '',
    iconColor: row.IconColor || '#0078D4',
    leaderUserId,
    leaderName,
    memberCount: Number(memberCountRow ? memberCountRow.c : 0),
    openWorkItemsCount: Number(openCountRow ? openCountRow.c : 0),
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

function allocateNextSequenceNumber(organizationId, teamId, type) {
  const currentMaxRow = db
    .prepare('SELECT MAX(SequenceNumber) AS MaxSeq FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND Type = ?')
    .get(organizationId, teamId, type);
  const seqRow = db
    .prepare('SELECT LastNumber FROM WorkItemSequences WHERE OrganizationId = ? AND TeamId = ? AND Type = ?')
    .get(organizationId, teamId, type);
  const currentMax = Number(currentMaxRow && currentMaxRow.MaxSeq ? currentMaxRow.MaxSeq : 0);
  const trackedLast = Number(seqRow && seqRow.LastNumber ? seqRow.LastNumber : 0);
  const nextNumber = Math.max(currentMax, trackedLast) + 1;
  db.prepare(`
    INSERT INTO WorkItemSequences (OrganizationId, TeamId, Type, LastNumber)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (OrganizationId, TeamId, Type)
    DO UPDATE SET LastNumber = excluded.LastNumber
  `).run(organizationId, teamId, type, nextNumber);
  return nextNumber;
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
  let assigneeTags = [];
  if (assigneeUserId) {
    const u = db.prepare('SELECT FullName, Username FROM Users WHERE Id = ? AND OrganizationId = ?').get(assigneeUserId, row.OrganizationId);
    assigneeName = u ? (u.FullName || u.Username) : null;
    assigneeTags = getUserTags(Number(row.OrganizationId), assigneeUserId);
  }
  const unresolvedDependencyCount = getUnresolvedDependencyCount(row.Id, row.OrganizationId);
  const sequenceNumber = Number(row.SequenceNumber || row.Id);
  return {
    id: row.Id,
    sequenceNumber,
    displayCode: formatDisplayCode(row.Type, sequenceNumber),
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
    assigneeTags,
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
  const hasLimit = userRow.DailyLimit !== null && userRow.DailyLimit !== undefined && Number(userRow.DailyLimit) > 0;
  const dailyLimit = hasLimit ? Math.max(1, Number(userRow.DailyLimit)) : 0;
  const existing = db
    .prepare('SELECT Id, CompletedPoints, DailyLimit FROM DailyProgressLogs WHERE OrganizationId = ? AND UserId = ? AND Date = ?')
    .get(organizationId, userId, dateStr);
  const nextPoints = Math.max(0, Number(existing ? existing.CompletedPoints : 0) + Math.round(pointsDelta));
  const effectiveLimit = hasLimit ? (existing ? Math.max(1, Number(existing.DailyLimit || dailyLimit)) : dailyLimit) : 0;
  const isBelowLimit = effectiveLimit > 0 && nextPoints < effectiveLimit ? 1 : 0;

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

function computeUserPeriodPoints(orgId, teamId, userId, activeSprint = null) {
  const stories = activeSprint
    ? db
        .prepare("SELECT Id, StoryPoints, Status FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND Type = 'UserStory' AND AssigneeUserId = ? AND SprintId = ?")
        .all(orgId, teamId, userId, activeSprint.Id)
    : db
        .prepare("SELECT Id, StoryPoints, Status FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND Type = 'UserStory' AND AssigneeUserId = ?")
        .all(orgId, teamId, userId);

  let assignedPoints = 0;
  let completedPoints = 0;
  for (const s of stories) {
    const pts = Math.max(0, Number(s.StoryPoints || 0));
    assignedPoints += pts;
    if (s.Status === 'Closed' && getUnresolvedDependencyCount(s.Id, orgId) === 0) {
      completedPoints += pts;
    }
  }
  const completionPercent = assignedPoints > 0
    ? Math.min(100, Math.round((completedPoints / assignedPoints) * 100))
    : null;
  return { assignedPoints, completedPoints, completionPercent };
}

function evaluateLowProgressForUser(userRow, referenceDate = new Date()) {
  if (!userRow || !userRow.IsActive || userRow.Role === 'Patron') {
    return {
      hasWarning: false,
      consecutiveBelowDays: 0,
      todayPoints: 0,
      dailyLimit: null,
      effectiveLimit: 0,
      assignedPoints: 0,
      completedPoints: 0,
      completionPercent: null,
    };
  }
  const orgId = Number(userRow.OrganizationId);
  const hasConfiguredLimit = userRow.DailyLimit !== null && userRow.DailyLimit !== undefined && Number(userRow.DailyLimit) > 0;
  const configuredLimit = hasConfiguredLimit ? Math.max(1, Number(userRow.DailyLimit)) : null;
  const workdays = getLastNWorkdays(3, referenceDate);
  const todayStr = getIsoDateStr(referenceDate);

  const activeSprint = userRow.TeamId
    ? db
        .prepare('SELECT * FROM Sprints WHERE OrganizationId = ? AND TeamId = ? AND IsClosed = 0 ORDER BY IsActive DESC, StartDate DESC LIMIT 1')
        .get(orgId, userRow.TeamId)
    : null;

  const { assignedPoints, completedPoints, completionPercent } = userRow.TeamId
    ? computeUserPeriodPoints(orgId, userRow.TeamId, userRow.Id, activeSprint)
    : { assignedPoints: 0, completedPoints: 0, completionPercent: null };

  const effectiveLimit = assignedPoints > 0 && configuredLimit !== null ? Math.min(configuredLimit, assignedPoints) : 0;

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

  // Kural 3: Atanmış işi olmayan, limiti atanmamış veya tüm puanlarını tamamlamış çalışan için ASLA uyarı üretme!
  if (assignedPoints === 0 || configuredLimit === null || completedPoints >= assignedPoints) {
    return {
      hasWarning: false,
      consecutiveBelowDays: 0,
      todayPoints,
      dailyLimit: configuredLimit,
      effectiveLimit,
      assignedPoints,
      completedPoints,
      completionPercent,
    };
  }

  const userCreatedDate = userRow.CreatedAt ? String(userRow.CreatedAt).slice(0, 10) : '';
  const hasAllThreeExplicitLogs = workdays.every((d) => logMap.has(d));
  const userExistedForFullWindow = Boolean(userCreatedDate) && userCreatedDate <= workdays[0];

  let consecutiveBelowDays = 0;
  for (let i = workdays.length - 1; i >= 0; i -= 1) {
    const d = workdays[i];
    const log = logMap.get(d);
    if (log) {
      const logTarget = Math.min(Number(log.DailyLimit || configuredLimit), assignedPoints);
      const below = Number(log.CompletedPoints) < logTarget;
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

    createNotification({
      organizationId: orgId,
      userId: userRow.Id,
      type: 'LowProgressWarning',
      title: 'Günlük Puan Hedefi Uyarısı',
      message: `${workdays[0]} - ${workdays[2]} tarihleri arasında 3 ardışık iş günü boyunca efektif günlük puan hedefinizin (${effectiveLimit} SP) altında kaldınız.`,
      windowKey,
    });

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
          title: `Ekip Üyesi İlerleme Uyarısı: ${displayName}`,
          message: `${displayName}, ${workdays[0]} - ${workdays[2]} arasındaki 3 ardışık iş gününde efektif günlük ${effectiveLimit} SP hedefinin altında kaldı.`,
          windowKey,
        });
      }
    }
  }

  return {
    hasWarning: shouldWarn,
    consecutiveBelowDays,
    todayPoints,
    dailyLimit: configuredLimit,
    effectiveLimit,
    assignedPoints,
    completedPoints,
    completionPercent,
  };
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

function getDependencyRecipients(orgId, depId) {
  if (!tableExists(db, 'DependencyRecipients')) return [];
  const rows = db.prepare(`
    SELECT dr.UserId, dr.TagId, dr.DepartmentId, dr.RoleDefinitionId, dr.RecipientStatus, dr.AwardedPoints,
           u.FullName, u.Username
    FROM DependencyRecipients dr
    INNER JOIN Users u ON u.Id = dr.UserId AND u.OrganizationId = dr.OrganizationId
    WHERE dr.OrganizationId = ? AND dr.DependencyId = ?
    ORDER BY u.FullName ASC
  `).all(orgId, depId);
  return rows.map((r) => ({
    userId: Number(r.UserId),
    fullName: r.FullName || r.Username,
    username: r.Username,
    tagId: r.TagId ? Number(r.TagId) : null,
    departmentId: r.DepartmentId ? Number(r.DepartmentId) : null,
    roleDefinitionId: r.RoleDefinitionId ? Number(r.RoleDefinitionId) : null,
    recipientStatus: r.RecipientStatus || 'OPEN',
    awardedPoints: Number(r.AwardedPoints || 0),
  }));
}

function normalizeDependency(row, viewerUserId = null) {
  if (!row) return null;
  const orgId = Number(row.OrganizationId);
  const hasWorkItem = row.SourceWorkItemId !== null && row.SourceWorkItemId !== undefined;
  const srcSeq = hasWorkItem ? Number(row.SourceWorkItemSequenceNumber || row.SourceWorkItemId) : null;
  const srcType = hasWorkItem ? (row.SourceWorkItemType || 'UserStory') : null;
  const rawMode = String(row.TargetMode || '').toUpperCase();
  const targetMode = ['TEAM', 'DEPARTMENT', 'USER', 'ROLE', 'TAG'].includes(rawMode) ? rawMode : 'TEAM';
  const basePoints = row.BasePoints !== undefined && row.BasePoints !== null ? Number(row.BasePoints) : 2;
  const bonusPoints = row.BonusPoints !== undefined && row.BonusPoints !== null ? Number(row.BonusPoints) : 0;
  const recipients = getDependencyRecipients(orgId, row.Id);
  const mine = viewerUserId ? recipients.find((r) => r.userId === Number(viewerUserId)) : null;

  return {
    id: row.Id,
    organizationId: orgId,
    sourceWorkItemId: hasWorkItem ? Number(row.SourceWorkItemId) : null,
    sourceWorkItemSequenceNumber: srcSeq,
    sourceWorkItemDisplayCode: hasWorkItem ? formatDisplayCode(srcType, srcSeq) : null,
    sourceWorkItemTitle: row.SourceWorkItemTitle || '',
    sourceWorkItemType: srcType,
    sourceWorkItemStatus: row.SourceWorkItemStatus || null,
    sourceSprintId: row.SourceSprintId !== null && row.SourceSprintId !== undefined ? Number(row.SourceSprintId) : null,
    sourceSprintName: row.SourceSprintName || null,
    sourceTeamId: Number(row.SourceTeamId),
    sourceTeamName: row.SourceTeamName || '',
    sourceTeamColor: row.SourceTeamColor || '#0078D4',
    targetMode,
    targetTeamId: row.TargetTeamId !== null && row.TargetTeamId !== undefined ? Number(row.TargetTeamId) : null,
    targetTeamName: row.TargetTeamName || '',
    targetTeamColor: row.TargetTeamColor || '#0078D4',
    targetDepartmentId: row.TargetDepartmentId !== null && row.TargetDepartmentId !== undefined ? Number(row.TargetDepartmentId) : null,
    targetDepartmentName: row.TargetDepartmentName || null,
    targetDepartmentColor: row.TargetDepartmentColor || '#0F766E',
    targetRoleDefinitionId: row.TargetRoleDefinitionId !== null && row.TargetRoleDefinitionId !== undefined ? Number(row.TargetRoleDefinitionId) : null,
    targetRoleName: row.TargetRoleName || null,
    targetRoleColor: row.TargetRoleColor || '#7C3AED',
    targetUserId: row.TargetUserId !== null && row.TargetUserId !== undefined ? Number(row.TargetUserId) : null,
    targetUserName: row.TargetUserName || null,
    targetUserTags: row.TargetUserId ? getUserTags(orgId, Number(row.TargetUserId)) : [],
    targetTagId: row.TargetTagId !== null && row.TargetTagId !== undefined ? Number(row.TargetTagId) : null,
    targetTagName: row.TargetTagName || null,
    targetTagColor: row.TargetTagColor || '#0078D4',
    basePoints,
    bonusPoints,
    totalPoints: basePoints + bonusPoints,
    recipients,
    myRecipientStatus: mine ? mine.recipientStatus : null,
    myAwardedPoints: mine ? mine.awardedPoints : 0,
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
      w.SequenceNumber AS SourceWorkItemSequenceNumber,
      w.Title AS SourceWorkItemTitle,
      w.Type AS SourceWorkItemType,
      w.Status AS SourceWorkItemStatus,
      sp.Name AS SourceSprintName,
      st.Name AS SourceTeamName,
      st.IconColor AS SourceTeamColor,
      tt.Name AS TargetTeamName,
      tt.IconColor AS TargetTeamColor,
      td.Name AS TargetDepartmentName,
      td.Color AS TargetDepartmentColor,
      tr.Name AS TargetRoleName,
      tr.Color AS TargetRoleColor,
      tu.FullName AS TargetUserName,
      tg.Name AS TargetTagName,
      tg.Color AS TargetTagColor,
      ru.FullName AS ResolvedByName
    FROM WorkItemDependencies d
    LEFT JOIN WorkItems w ON w.Id = d.SourceWorkItemId AND w.OrganizationId = d.OrganizationId
    LEFT JOIN Sprints sp ON sp.Id = d.SourceSprintId AND sp.OrganizationId = d.OrganizationId
    INNER JOIN Teams st ON st.Id = d.SourceTeamId AND st.OrganizationId = d.OrganizationId
    LEFT JOIN Teams tt ON tt.Id = d.TargetTeamId AND tt.OrganizationId = d.OrganizationId
    LEFT JOIN Departments td ON td.Id = d.TargetDepartmentId AND td.OrganizationId = d.OrganizationId
    LEFT JOIN RoleDefinitions tr ON tr.Id = d.TargetRoleDefinitionId AND tr.OrganizationId = d.OrganizationId
    LEFT JOIN Users tu ON tu.Id = d.TargetUserId AND tu.OrganizationId = d.OrganizationId
    LEFT JOIN Tags tg ON tg.Id = d.TargetTagId AND tg.OrganizationId = d.OrganizationId
    LEFT JOIN Users ru ON ru.Id = d.ResolvedByUserId AND ru.OrganizationId = d.OrganizationId
    WHERE d.Id = ? AND d.OrganizationId = ?
  `).get(depId, organizationId);
}

function validateInlineDependencies(rawDependencies, sourceTeamId, orgId, currentUser) {
  if (rawDependencies === undefined || rawDependencies === null) {
    return { items: [] };
  }
  if (!Array.isArray(rawDependencies)) {
    return { status: 400, error: 'Bağımlılık listesi geçerli bir dizi olmalıdır.' };
  }
  if (rawDependencies.length === 0) {
    return { items: [] };
  }
  if (currentUser.role === 'Member' && !currentUser.permissions.canManageDependencies) {
    return {
      status: 403,
      error: 'Birimler arası bağımlılık ekleme yetkiniz bulunmamaktadır (CanManageDependencies izni gereklidir).',
    };
  }
  if (rawDependencies.length > 20) {
    return { status: 400, error: 'Tek seferde en fazla 20 bağımlılık eklenebilir.' };
  }

  const validated = [];
  for (const raw of rawDependencies) {
    if (!raw || typeof raw !== 'object') {
      return { status: 400, error: 'Geçersiz bağımlılık kaydı.' };
    }
    const targetTeamId = parseInt(raw.targetTeamId, 10);
    const description = typeof raw.description === 'string' ? raw.description.trim() : '';
    const optionalSourceWorkItemId =
      raw.sourceWorkItemId !== undefined && raw.sourceWorkItemId !== null && raw.sourceWorkItemId !== ''
        ? parseInt(raw.sourceWorkItemId, 10)
        : null;

    if (!targetTeamId) {
      return { status: 400, error: 'Her bağımlılık satırı için hedef birim seçilmelidir.' };
    }
    if (targetTeamId === Number(sourceTeamId)) {
      return { status: 400, error: 'Bağımlılık aynı ekibe değil farklı bir birime tanımlanmalıdır.' };
    }
    const targetTeam = db.prepare('SELECT Id, Name FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId);
    if (!targetTeam) {
      return { status: 404, error: 'Seçilen hedef birim organizasyonunuzda bulunamadı.' };
    }
    if (description.length < 1) {
      return { status: 400, error: DEPENDENCY_DESCRIPTION_REQUIRED_MESSAGE };
    }
    if (description.length > 1000) {
      return { status: 400, error: DEPENDENCY_DESCRIPTION_MAX_MESSAGE };
    }
    if (optionalSourceWorkItemId !== null) {
      const srcItem = db
        .prepare('SELECT Id, TeamId FROM WorkItems WHERE Id = ? AND OrganizationId = ?')
        .get(optionalSourceWorkItemId, orgId);
      if (!srcItem || Number(srcItem.TeamId) !== Number(sourceTeamId)) {
        return { status: 400, error: 'Bağlantılı iş öğesi bu ekipte bulunamadı.' };
      }
    }
    validated.push({
      targetTeamId,
      targetTeamName: targetTeam.Name,
      description,
      sourceWorkItemId: optionalSourceWorkItemId,
    });
  }
  return { items: validated };
}

function insertDependencyWithNotifications({
  orgId,
  sourceTeam,
  sourceWorkItemId = null,
  sourceWorkItemDisplay = null,
  sourceWorkItemTitle = null,
  sourceSprintId = null,
  sourceSprintName = null,
  targetTeamId,
  targetTeamName,
  description,
  actorUserId,
  clientIp,
}) {
  const result = db.prepare(`
    INSERT INTO WorkItemDependencies (OrganizationId, SourceWorkItemId, SourceSprintId, SourceTeamId, TargetTeamId, Description, Status, CreatedAt)
    VALUES (?, ?, ?, ?, ?, ?, 'Pending', datetime('now'))
  `).run(orgId, sourceWorkItemId, sourceSprintId, sourceTeam.Id, targetTeamId, description);
  const depId = Number(result.lastInsertRowid);

  if (sourceWorkItemId) {
    recordActivity(sourceWorkItemId, 'Created', 'ExternalDependency', null, `${targetTeamName} birimine bağımlılık eklendi: ${description.slice(0, 120)}`);
  }

  const contextLabel = sourceWorkItemId
    ? `${sourceWorkItemDisplay || `Öğe #${sourceWorkItemId}`} (${sourceWorkItemTitle || ''})`
    : `${sourceSprintName || `Sprint #${sourceSprintId}`}`;

  const targetLeaders = db
    .prepare("SELECT Id FROM Users WHERE OrganizationId = ? AND TeamId = ? AND Role = 'Leader' AND IsActive = 1")
    .all(orgId, targetTeamId);
  for (const leader of targetLeaders) {
    createNotification({
      organizationId: orgId,
      userId: leader.Id,
      type: 'DependencyCreated',
      title: `Yeni Gelen Bağımlılık: ${sourceTeam.Name}`,
      message: `${sourceTeam.Name} ekibi ${contextLabel} için biriminizden destek bekliyor: ${description.slice(0, 160)}`,
      relatedWorkItemId: sourceWorkItemId,
    });
  }

  writeAuditLog({
    organizationId: orgId,
    userId: actorUserId,
    teamId: sourceTeam.Id,
    action: 'DEPENDENCY_CREATED',
    targetType: 'WorkItemDependency',
    targetId: depId,
    details: `${contextLabel} için ${targetTeamName} birimine bağımlılık oluşturuldu.`,
    ipAddress: clientIp,
  });

  return depId;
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

function serveStaticFile(req, res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const headers = {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    };
    if (isHttpsRequest(req) || process.env.NODE_ENV === 'production') {
      headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
    }
    res.writeHead(200, headers);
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
    serveStaticFile(req, res, resolvedPath);
    return;
  }

  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    serveStaticFile(req, res, indexHtml);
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

  // GET /api/org-presets (Public — 10 Turkish sector presets)
  if (req.method === 'GET' && pathname === '/api/org-presets') {
    return sendJson(req, res, 200, listPresetsForClient());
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
    const rawCompanyType = typeof body.companyType === 'string' ? body.companyType.trim().toLowerCase() : 'software_tech';
    const companyType = isValidCompanyType(rawCompanyType) ? rawCompanyType : 'general_custom';
    const preset = getPresetByKey(companyType);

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
    let seededCounts = { createdDepartments: 0, createdRoles: 0 };
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      orgSlug = generateUniqueOrgSlug(db, companyName);
      const orgResult = db.prepare(`
        INSERT INTO Organizations (Name, Slug, CompanyType, CompanyTypeLabel, CreatedAt)
        VALUES (?, ?, ?, ?, datetime('now'))
      `).run(companyName, orgSlug, preset.key, preset.label);
      orgId = Number(orgResult.lastInsertRowid);

      seededCounts = seedOrganizationPresets(db, orgId, preset.key);
      const patronRoleRow = db
        .prepare("SELECT Id FROM RoleDefinitions WHERE OrganizationId = ? AND (IsPatron = 1 OR Code = 'PATRON') LIMIT 1")
        .get(orgId);
      const patronRoleId = patronRoleRow ? Number(patronRoleRow.Id) : null;

      const pwHash = hashPassword(password);
      const insertUser = db.prepare(`
        INSERT INTO Users (OrganizationId, TeamId, Username, Email, FullName, PasswordHash, Role, RoleDefinitionId, HierarchyLevel, IsActive, MustChangePassword, ProfileCompleted, FailedLoginAttempts, CreatedAt)
        VALUES (?, NULL, ?, ?, ?, ?, 'Patron', ?, 100, 1, 0, 1, 0, datetime('now'))
      `).run(orgId, username, email, fullName, pwHash, patronRoleId);

      const userId = Number(insertUser.lastInsertRowid);
      db.prepare(`
        INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies, CanViewSubordinateAudit)
        VALUES (?, 1, 1, 1, 1, 1, 1)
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
      actorRole: 'Patron',
      actorHierarchyLevel: 100,
      teamId: null,
      action: 'COMPANY_REGISTERED',
      targetType: 'Organization',
      targetId: orgId,
      details: `${companyName} (${orgSlug} · ${preset.label}) oluşturuldu; ${seededCounts.createdDepartments} departman ve ${seededCounts.createdRoles} rol tanımlandı.`,
      ipAddress: clientIp,
    });

    return sendJson(
      req,
      res,
      201,
      {
        accessToken,
        user,
        organization: {
          id: orgId,
          name: companyName,
          slug: orgSlug,
          companyType: preset.key,
          companyTypeLabel: preset.label,
        },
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

  // POST /api/auth/complete-onboarding (Forced first-login password + email + optional phone/bio)
  if (req.method === 'POST' && pathname === '/api/auth/complete-onboarding') {
    const user = authenticateRequest(req, res, { allowMustChangePassword: true });
    if (!user) return;

    const body = await parseBody(req);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = body.confirmPassword !== undefined ? String(body.confirmPassword) : newPassword;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : '';
    const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : '';

    if (newPassword !== confirmPassword) {
      return sendJson(req, res, 400, { message: 'Yeni şifre ve şifre tekrarı birbiriyle eşleşmiyor.' });
    }
    const pwError = validatePasswordPolicy(newPassword);
    if (pwError) {
      return sendJson(req, res, 400, { message: pwError });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return sendJson(req, res, 400, { message: 'Geçerli bir e-posta adresi girmek zorunludur.' });
    }

    const userRow = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(user.id, user.organizationId);
    if (!userRow) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    if (currentPassword && !verifyPassword(currentPassword, userRow.PasswordHash)) {
      return sendJson(req, res, 401, { message: 'Mevcut geçici şifreniz hatalı.' });
    }
    if (verifyPassword(newPassword, userRow.PasswordHash)) {
      return sendJson(req, res, 400, { message: 'Yeni kalıcı şifreniz geçici şifrenizden farklı olmalıdır.' });
    }

    const dupEmail = db
      .prepare('SELECT Id FROM Users WHERE lower(Email) = ? AND Id != ?')
      .get(email, user.id);
    if (dupEmail) {
      return sendJson(req, res, 409, { message: 'Bu e-posta adresi başka bir hesapta zaten kayıtlı.' });
    }

    // Security: NEVER accept role, dailyLimit, organizationId, tags, or permissions from onboarding payload
    const newHash = hashPassword(newPassword);
    db.prepare(`
      UPDATE Users
      SET PasswordHash = ?,
          Email = ?,
          Phone = ?,
          Bio = ?,
          MustChangePassword = 0,
          ProfileCompleted = 1,
          FailedLoginAttempts = 0,
          LockoutEnd = NULL
      WHERE Id = ? AND OrganizationId = ?
    `).run(newHash, email, phone || null, bio || null, user.id, user.organizationId);

    revokeAllUserRefreshTokens(user.id);
    const updatedRow = db.prepare('SELECT * FROM Users WHERE Id = ?').get(user.id);
    const updatedUser = normalizeUser(updatedRow);
    const accessToken = signAccessToken(updatedUser);
    const refresh = issueRefreshToken(updatedUser.id);

    writeAuditLog({
      organizationId: updatedUser.organizationId,
      userId: updatedUser.id,
      actorRole: updatedUser.role,
      targetUserId: updatedUser.id,
      teamId: updatedUser.teamId,
      action: 'USER_ONBOARDING_COMPLETED',
      targetType: 'User',
      targetId: updatedUser.id,
      details: `${updatedUser.fullName} (@${updatedUser.username}) ilk giriş profil kurulumunu tamamladı.`,
      metadata: {
        targetUserName: updatedUser.fullName,
        changes: [
          { field: 'profileCompleted', label: 'Profil Durumu', oldValue: 'Bekliyor', newValue: 'Tamamlandı' },
          { field: 'email', label: 'E-posta', oldValue: userRow.Email || '-', newValue: email },
        ],
      },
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
  // OVERVIEW, SELF-PROFILE, ORG SETTINGS, DEPARTMENTS, ROLES & ORG CHART
  // ----------------------------------------------------

  // GET /api/overview — Lightweight KPI summary for Genel Bakış
  if (req.method === 'GET' && pathname === '/api/overview') {
    const teamCount = db.prepare('SELECT COUNT(*) AS c FROM Teams WHERE OrganizationId = ?').get(orgId).c;
    const activeUserCount = db.prepare('SELECT COUNT(*) AS c FROM Users WHERE OrganizationId = ? AND IsActive = 1').get(orgId).c;
    const pendingOnboardingCount = db
      .prepare('SELECT COUNT(*) AS c FROM Users WHERE OrganizationId = ? AND IsActive = 1 AND (MustChangePassword = 1 OR ProfileCompleted = 0)')
      .get(orgId).c;
    const deptCount = db.prepare('SELECT COUNT(*) AS c FROM Departments WHERE OrganizationId = ? AND IsArchived = 0').get(orgId).c;
    const openWorkItemsCount = db.prepare("SELECT COUNT(*) AS c FROM WorkItems WHERE OrganizationId = ? AND Status != 'Closed'").get(orgId).c;
    const myOpenTasks = db.prepare(`
      SELECT w.Id, w.TeamId, w.SequenceNumber, w.Type, w.Title, w.Status, w.Priority, w.StoryPoints, t.Name AS TeamName
      FROM WorkItems w
      LEFT JOIN Teams t ON t.Id = w.TeamId AND t.OrganizationId = w.OrganizationId
      WHERE w.OrganizationId = ? AND w.AssigneeUserId = ? AND w.Status != 'Closed'
      ORDER BY CASE w.Priority WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END, w.Id DESC
      LIMIT 8
    `).all(orgId, currentUser.id).map((w) => ({
      id: w.Id,
      teamId: w.TeamId,
      teamName: w.TeamName || '',
      type: w.Type,
      sequenceNumber: w.SequenceNumber || w.Id,
      displayCode: formatDisplayCode(w.Type, w.SequenceNumber || w.Id),
      title: w.Title,
      status: w.Status,
      priority: w.Priority || 'Medium',
      storyPoints: w.StoryPoints ?? null,
    }));
    const pendingDepsCount = db
      .prepare("SELECT COUNT(*) AS c FROM WorkItemDependencies WHERE OrganizationId = ? AND Status IN ('Pending', 'InProgress')")
      .get(orgId).c;
    const myPendingDeps = db.prepare(`
      SELECT DISTINCT d.*,
        w.SequenceNumber AS SourceWorkItemSequenceNumber,
        w.Title AS SourceWorkItemTitle,
        w.Type AS SourceWorkItemType,
        w.Status AS SourceWorkItemStatus,
        sp.Name AS SourceSprintName,
        st.Name AS SourceTeamName,
        st.IconColor AS SourceTeamColor,
        tt.Name AS TargetTeamName,
        tt.IconColor AS TargetTeamColor,
        td.Name AS TargetDepartmentName,
        td.Color AS TargetDepartmentColor,
        tr.Name AS TargetRoleName,
        tr.Color AS TargetRoleColor,
        tu.FullName AS TargetUserName,
        tg.Name AS TargetTagName,
        tg.Color AS TargetTagColor,
        ru.FullName AS ResolvedByName
      FROM WorkItemDependencies d
      LEFT JOIN WorkItems w ON w.Id = d.SourceWorkItemId AND w.OrganizationId = d.OrganizationId
      LEFT JOIN Sprints sp ON sp.Id = d.SourceSprintId AND sp.OrganizationId = d.OrganizationId
      INNER JOIN Teams st ON st.Id = d.SourceTeamId AND st.OrganizationId = d.OrganizationId
      LEFT JOIN Teams tt ON tt.Id = d.TargetTeamId AND tt.OrganizationId = d.OrganizationId
      LEFT JOIN Departments td ON td.Id = d.TargetDepartmentId AND td.OrganizationId = d.OrganizationId
      LEFT JOIN RoleDefinitions tr ON tr.Id = d.TargetRoleDefinitionId AND tr.OrganizationId = d.OrganizationId
      LEFT JOIN Users tu ON tu.Id = d.TargetUserId AND tu.OrganizationId = d.OrganizationId
      LEFT JOIN Tags tg ON tg.Id = d.TargetTagId AND tg.OrganizationId = d.OrganizationId
      LEFT JOIN Users ru ON ru.Id = d.ResolvedByUserId AND ru.OrganizationId = d.OrganizationId
      LEFT JOIN DependencyRecipients dr ON dr.DependencyId = d.Id AND dr.OrganizationId = d.OrganizationId
      WHERE d.OrganizationId = ? AND d.Status IN ('Pending', 'InProgress')
        AND (? = 1 OR d.TargetTeamId = ? OR d.TargetUserId = ? OR dr.UserId = ? OR d.SourceTeamId = ?)
      ORDER BY d.CreatedAt DESC
      LIMIT 6
    `).all(orgId, currentUser.isPatron ? 1 : 0, currentUser.teamId ?? -1, currentUser.id, currentUser.id, currentUser.teamId ?? -1)
      .map((r) => normalizeDependency(r, currentUser.id));

    const unreadMessages = getUnreadMessageCounts(orgId, currentUser.id);
    const unreadNotifRow = db
      .prepare('SELECT COUNT(*) AS c FROM Notifications WHERE OrganizationId = ? AND UserId = ? AND IsRead = 0')
      .get(orgId, currentUser.id);

    return sendJson(req, res, 200, {
      kpis: {
        teamCount: Number(teamCount),
        activeUserCount: Number(activeUserCount),
        pendingOnboardingCount: Number(pendingOnboardingCount),
        departmentCount: Number(deptCount),
        openWorkItemsCount: Number(openWorkItemsCount),
        pendingDepsCount: Number(pendingDepsCount),
        unreadMessagesTotal: Number(unreadMessages.total || 0),
        unreadNotifications: Number(unreadNotifRow ? unreadNotifRow.c : 0),
      },
      myOpenTasks,
      myPendingDeps,
    });
  }

  // PATCH /api/profile — Self-service safe fields ONLY (never role/level/limit/dept/permissions)
  if (req.method === 'PATCH' && pathname === '/api/profile') {
    const body = await parseBody(req);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(currentUser.id, orgId);
    if (!target) return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });

    const nextPhone = body.phone !== undefined ? (typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : '') : (target.Phone || '');
    const nextBio = body.bio !== undefined ? (typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : '') : (target.Bio || '');
    const nextEmailRaw = body.email !== undefined ? (typeof body.email === 'string' ? body.email.trim().toLowerCase() : '') : (target.Email || '');
    let nextEmail = target.Email || null;
    if (body.email !== undefined) {
      if (!nextEmailRaw) {
        nextEmail = null;
      } else {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmailRaw) || nextEmailRaw.length > 160) {
          return sendJson(req, res, 400, { message: 'Geçerli bir e-posta adresi giriniz veya boş bırakınız.' });
        }
        const dup = db.prepare('SELECT Id FROM Users WHERE lower(Email) = ? AND Id != ?').get(nextEmailRaw, currentUser.id);
        if (dup) return sendJson(req, res, 409, { message: 'Bu e-posta adresi başka bir kullanıcıda kayıtlı.' });
        nextEmail = nextEmailRaw;
      }
    }

    db.prepare('UPDATE Users SET Email = ?, Phone = ?, Bio = ? WHERE Id = ? AND OrganizationId = ?')
      .run(nextEmail, nextPhone || null, nextBio || null, currentUser.id, orgId);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      targetUserId: currentUser.id,
      targetHierarchyLevel: currentUser.hierarchyLevel,
      action: 'PROFILE_SELF_UPDATED',
      targetType: 'User',
      targetId: currentUser.id,
      details: `${currentUser.fullName} iletişim / biyografi bilgilerini güncelledi.`,
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(currentUser.id, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  // GET /api/organization/settings
  if (req.method === 'GET' && pathname === '/api/organization/settings') {
    const orgRow = db.prepare('SELECT Id, Name, Slug, CompanyType, CompanyTypeLabel, CreatedAt FROM Organizations WHERE Id = ?').get(orgId);
    if (!orgRow) return sendJson(req, res, 404, { message: 'Organizasyon bulunamadı.' });
    return sendJson(req, res, 200, {
      id: Number(orgRow.Id),
      name: orgRow.Name,
      slug: orgRow.Slug,
      companyType: orgRow.CompanyType || 'software_tech',
      companyTypeLabel: orgRow.CompanyTypeLabel || 'Yazılım & Teknoloji',
      createdAt: orgRow.CreatedAt,
      presets: listPresetsForClient(),
    });
  }

  // PATCH /api/organization/settings (Patron 100 ONLY)
  if (req.method === 'PATCH' && pathname === '/api/organization/settings') {
    if (!currentUser.isPatron && currentUser.hierarchyLevel < 100) {
      return sendJson(req, res, 403, { message: 'Şirket ayarlarını yalnızca Patron (Seviye 100) değiştirebilir.' });
    }
    const body = await parseBody(req);
    const orgRow = db.prepare('SELECT * FROM Organizations WHERE Id = ?').get(orgId);
    if (!orgRow) return sendJson(req, res, 404, { message: 'Organizasyon bulunamadı.' });

    const nextName = typeof body.name === 'string' && body.name.trim().length >= 2
      ? body.name.trim().slice(0, 160)
      : orgRow.Name;
    const rawType = typeof body.companyType === 'string' ? body.companyType.trim().toLowerCase() : (orgRow.CompanyType || 'software_tech');
    if (!isValidCompanyType(rawType)) {
      return sendJson(req, res, 400, { message: 'Geçersiz şirket türü / sektör seçimi.' });
    }
    const preset = getPresetByKey(rawType);
    const applyMissingPresets = Boolean(body.applyMissingPresets);

    let seeded = { createdDepartments: 0, createdRoles: 0 };
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      db.prepare('UPDATE Organizations SET Name = ?, CompanyType = ?, CompanyTypeLabel = ? WHERE Id = ?')
        .run(nextName, preset.key, preset.label, orgId);
      if (applyMissingPresets) {
        seeded = seedOrganizationPresets(db, orgId, preset.key, { onlyMissing: true });
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      action: 'ORG_SETTINGS_UPDATED',
      targetType: 'Organization',
      targetId: orgId,
      details: `Şirket ayarları güncellendi: ${nextName} (${preset.label})${applyMissingPresets ? ` · +${seeded.createdDepartments} departman, +${seeded.createdRoles} rol eklendi.` : ''}`,
      metadata: {
        changes: [
          ...(nextName !== orgRow.Name ? [{ field: 'name', label: 'Şirket Adı', oldValue: orgRow.Name, newValue: nextName }] : []),
          ...(preset.key !== orgRow.CompanyType ? [{ field: 'companyType', label: 'Sektör', oldValue: orgRow.CompanyTypeLabel || orgRow.CompanyType, newValue: preset.label }] : []),
        ],
      },
      ipAddress: clientIp,
    });

    return sendJson(req, res, 200, {
      id: orgId,
      name: nextName,
      slug: orgRow.Slug,
      companyType: preset.key,
      companyTypeLabel: preset.label,
      addedDepartments: seeded.createdDepartments,
      addedRoles: seeded.createdRoles,
    });
  }

  // GET /api/departments (flat + tree helper)
  if (req.method === 'GET' && pathname === '/api/departments') {
    const includeArchived = searchParams.get('includeArchived') === 'true';
    const whereArch = includeArchived ? '' : 'AND d.IsArchived = 0';
    const rows = db.prepare(`
      SELECT d.*,
             COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN ud.UserId END) AS MemberCount
      FROM Departments d
      LEFT JOIN UserDepartments ud ON ud.DepartmentId = d.Id AND ud.OrganizationId = d.OrganizationId
      LEFT JOIN Users u ON u.Id = ud.UserId AND u.OrganizationId = ud.OrganizationId
      WHERE d.OrganizationId = ? ${whereArch}
      GROUP BY d.Id
      ORDER BY d.SortOrder ASC, d.Name ASC, d.Id ASC
    `).all(orgId);

    const items = rows.map((d) => ({
      id: Number(d.Id),
      organizationId: Number(d.OrganizationId),
      name: d.Name,
      normalizedName: d.NormalizedName,
      parentDepartmentId: d.ParentDepartmentId !== null && d.ParentDepartmentId !== undefined ? Number(d.ParentDepartmentId) : null,
      iconName: d.IconName || 'IconFolder',
      color: d.Color || '#0078D4',
      isSystemPreset: Boolean(d.IsSystemPreset),
      isArchived: Boolean(d.IsArchived),
      sortOrder: Number(d.SortOrder || 100),
      memberCount: Number(d.MemberCount || 0),
      createdAt: d.CreatedAt,
    }));
    return sendJson(req, res, 200, items);
  }

  // POST /api/departments (Patron 100 or COMPANY-scope >= 90)
  if (req.method === 'POST' && pathname === '/api/departments') {
    if (!currentUser.isPatron && !(currentUser.scopeType === 'COMPANY' && currentUser.hierarchyLevel >= 90)) {
      return sendJson(req, res, 403, { message: 'Departman oluşturma yetkiniz bulunmuyor.' });
    }
    const body = await parseBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 80) {
      return sendJson(req, res, 400, { message: 'Departman adı 2 ile 80 karakter arasında olmalıdır.' });
    }
    const parentDepartmentId = body.parentDepartmentId ? parseInt(body.parentDepartmentId, 10) : null;
    if (parentDepartmentId) {
      const parent = db.prepare('SELECT Id FROM Departments WHERE Id = ? AND OrganizationId = ?').get(parentDepartmentId, orgId);
      if (!parent) return sendJson(req, res, 404, { message: 'Üst departman şirketinizde bulunamadı.' });
    }
    const norm = normalizeDeptName(name);
    const dup = db
      .prepare('SELECT Id FROM Departments WHERE OrganizationId = ? AND COALESCE(ParentDepartmentId, 0) = COALESCE(?, 0) AND NormalizedName = ?')
      .get(orgId, parentDepartmentId, norm);
    if (dup) {
      return sendJson(req, res, 409, { message: 'Bu isimde bir departman zaten mevcut.' });
    }
    const iconName = typeof body.iconName === 'string' && /^Icon[A-Za-z0-9]+$/.test(body.iconName) ? body.iconName : 'IconFolder';
    const color = typeof body.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.color) ? body.color : '#0078D4';
    const sortOrder = Number.isInteger(Number(body.sortOrder)) ? Number(body.sortOrder) : 200;

    const r = db.prepare(`
      INSERT INTO Departments (OrganizationId, Name, NormalizedName, ParentDepartmentId, IconName, Color, IsSystemPreset, IsArchived, SortOrder, CreatedAt)
      VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, datetime('now'))
    `).run(orgId, name, norm, parentDepartmentId, iconName, color, sortOrder);
    const deptId = Number(r.lastInsertRowid);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      action: 'DEPARTMENT_CREATED',
      targetType: 'Department',
      targetId: deptId,
      details: `Departman oluşturuldu: ${name}`,
      ipAddress: clientIp,
    });

    return sendJson(req, res, 201, {
      id: deptId,
      organizationId: orgId,
      name,
      normalizedName: norm,
      parentDepartmentId,
      iconName,
      color,
      isSystemPreset: false,
      isArchived: false,
      sortOrder,
      memberCount: 0,
    });
  }

  // PUT / PATCH / DELETE /api/departments/:id
  const deptMatch = pathname.match(/^\/api\/departments\/(\d+)$/);
  if (deptMatch && (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE')) {
    if (!currentUser.isPatron && !(currentUser.scopeType === 'COMPANY' && currentUser.hierarchyLevel >= 90)) {
      return sendJson(req, res, 403, { message: 'Departman düzenleme/arşivleme yetkiniz bulunmuyor.' });
    }
    const deptId = parseInt(deptMatch[1], 10);
    const existing = db.prepare('SELECT * FROM Departments WHERE Id = ? AND OrganizationId = ?').get(deptId, orgId);
    if (!existing) {
      return sendJson(req, res, 404, { message: 'Departman bulunamadı.' });
    }

    if (req.method === 'DELETE') {
      db.prepare('UPDATE Departments SET IsArchived = 1 WHERE Id = ? AND OrganizationId = ?').run(deptId, orgId);
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        actorHierarchyLevel: currentUser.hierarchyLevel,
        action: 'DEPARTMENT_ARCHIVED',
        targetType: 'Department',
        targetId: deptId,
        details: `Departman arşivlendi: ${existing.Name}`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 200, { id: deptId, isArchived: true });
    }

    const body = await parseBody(req);
    const nextName = typeof body.name === 'string' && body.name.trim().length >= 2 ? body.name.trim().slice(0, 80) : existing.Name;
    const nextNorm = normalizeDeptName(nextName);
    const nextParent = body.parentDepartmentId !== undefined
      ? (body.parentDepartmentId ? parseInt(body.parentDepartmentId, 10) : null)
      : (existing.ParentDepartmentId ?? null);
    if (nextParent === deptId) {
      return sendJson(req, res, 400, { message: 'Bir departman kendisinin alt birimi olamaz.' });
    }
    if (nextParent) {
      const pSubtree = getDepartmentSubtreeIds(orgId, [deptId]);
      if (pSubtree.has(nextParent)) {
        return sendJson(req, res, 400, { message: 'Döngüsel departman hiyerarşisi oluşturulamaz.' });
      }
      const pRow = db.prepare('SELECT Id FROM Departments WHERE Id = ? AND OrganizationId = ?').get(nextParent, orgId);
      if (!pRow) return sendJson(req, res, 404, { message: 'Üst departman bulunamadı.' });
    }
    const nextColor = typeof body.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.color) ? body.color : existing.Color;
    const nextIcon = typeof body.iconName === 'string' && /^Icon[A-Za-z0-9]+$/.test(body.iconName) ? body.iconName : existing.IconName;
    const nextArchived = body.isArchived !== undefined ? (body.isArchived ? 1 : 0) : existing.IsArchived;

    db.prepare(`
      UPDATE Departments
      SET Name = ?, NormalizedName = ?, ParentDepartmentId = ?, Color = ?, IconName = ?, IsArchived = ?
      WHERE Id = ? AND OrganizationId = ?
    `).run(nextName, nextNorm, nextParent, nextColor, nextIcon, nextArchived, deptId, orgId);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      action: 'DEPARTMENT_UPDATED',
      targetType: 'Department',
      targetId: deptId,
      details: `Departman güncellendi: ${existing.Name} -> ${nextName}`,
      ipAddress: clientIp,
    });

    return sendJson(req, res, 200, {
      id: deptId,
      name: nextName,
      normalizedName: nextNorm,
      parentDepartmentId: nextParent,
      color: nextColor,
      iconName: nextIcon,
      isArchived: Boolean(nextArchived),
    });
  }

  // PUT /api/users/:id/departments (guarded by canActOnTarget)
  const userDeptsMatch = pathname.match(/^\/api\/users\/(\d+)\/departments$/);
  if (req.method === 'PUT' && userDeptsMatch) {
    const targetId = parseInt(userDeptsMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ?').get(targetId);
    const gate = canActOnTarget(currentUser, target, 'departments');
    if (!gate.allowed) {
      return sendJson(req, res, gate.status || 403, { message: gate.message });
    }
    const body = await parseBody(req);
    const entries = Array.isArray(body.departments) ? body.departments : (Array.isArray(body.departmentIds) ? body.departmentIds : []);
    const resDepts = setUserDepartments(orgId, targetId, entries, currentUser.id);
    if (resDepts.error) {
      return sendJson(req, res, 400, { message: resDepts.error });
    }
    const oldNames = resDepts.oldDepts.map((d) => d.name).join(', ') || '-';
    const newNames = resDepts.newDepts.map((d) => d.name).join(', ') || '-';
    if (oldNames !== newNames) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        actorHierarchyLevel: currentUser.hierarchyLevel,
        targetUserId: targetId,
        targetHierarchyLevel: Number(target.HierarchyLevel || 25),
        action: 'USER_DEPARTMENTS_UPDATED',
        targetType: 'User',
        targetId,
        details: `${target.FullName} departmanları güncellendi: ${oldNames} -> ${newNames}`,
        metadata: {
          targetUserName: target.FullName,
          changes: [{ field: 'departments', label: 'Departmanlar', oldValue: oldNames, newValue: newNames }],
        },
        ipAddress: clientIp,
      });
    }
    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  // GET /api/roles
  if (req.method === 'GET' && pathname === '/api/roles') {
    const rows = db.prepare(`
      SELECT r.*,
             COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN u.Id END) AS UserCount
      FROM RoleDefinitions r
      LEFT JOIN Users u ON u.RoleDefinitionId = r.Id AND u.OrganizationId = r.OrganizationId
      WHERE r.OrganizationId = ?
      GROUP BY r.Id
      ORDER BY r.HierarchyLevel DESC, r.Name ASC
    `).all(orgId);
    return sendJson(req, res, 200, rows.map(normalizeRoleDefinition));
  }

  // POST /api/roles (Patron 100 ONLY; levels 1-99 only)
  if (req.method === 'POST' && pathname === '/api/roles') {
    if (!currentUser.isPatron && currentUser.hierarchyLevel < 100) {
      return sendJson(req, res, 403, { message: 'Yeni rol tanımlama yetkisi yalnızca Patron (Seviye 100) rolündedir.' });
    }
    const body = await parseBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 80) {
      return sendJson(req, res, 400, { message: 'Rol adı 2 ile 80 karakter arasında olmalıdır.' });
    }
    const hierarchyLevel = parseInt(body.hierarchyLevel, 10);
    if (!Number.isInteger(hierarchyLevel) || hierarchyLevel < 1 || hierarchyLevel > 99) {
      return sendJson(req, res, 400, { message: 'Hiyerarşi seviyesi 1 ile 99 arasında bir tam sayı olmalıdır (100 yalnızca Patron içindir).' });
    }
    const scopeType = ['COMPANY', 'DEPARTMENT', 'TEAM'].includes(String(body.scopeType || '').toUpperCase())
      ? String(body.scopeType).toUpperCase()
      : 'TEAM';
    const rawCode = typeof body.code === 'string' && body.code.trim()
      ? body.code.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_')
      : name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 32) || `ROLE_${Date.now()}`;
    const code = rawCode === 'PATRON' ? `CUSTOM_${Date.now()}` : rawCode;
    const dup = db.prepare('SELECT Id FROM RoleDefinitions WHERE OrganizationId = ? AND Code = ?').get(orgId, code);
    const finalCode = dup ? `${code}_${Math.floor(Math.random() * 900 + 100)}` : code;
    const color = typeof body.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.color) ? body.color : '#0078D4';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';
    const perms = body.defaultPermissions && typeof body.defaultPermissions === 'object'
      ? {
          canCreateEpic: Boolean(body.defaultPermissions.canCreateEpic),
          canCreateFeature: Boolean(body.defaultPermissions.canCreateFeature),
          canCreateUserStory: Boolean(body.defaultPermissions.canCreateUserStory),
          canCreateSprint: Boolean(body.defaultPermissions.canCreateSprint),
          canManageDependencies: Boolean(body.defaultPermissions.canManageDependencies),
          canViewSubordinateAudit: Boolean(body.defaultPermissions.canViewSubordinateAudit),
        }
      : defaultPermissionsForRole(syncLegacyRoleFromLevel(hierarchyLevel), hierarchyLevel);

    const r = db.prepare(`
      INSERT INTO RoleDefinitions (OrganizationId, Name, Code, HierarchyLevel, ScopeType, IsPatron, IsProtected, Color, Description, DefaultPermissionsJson, CreatedAt)
      VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, datetime('now'))
    `).run(orgId, name, finalCode, hierarchyLevel, scopeType, color, description, JSON.stringify(perms));
    const roleId = Number(r.lastInsertRowid);

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      action: 'ROLE_CREATED',
      targetType: 'RoleDefinition',
      targetId: roleId,
      details: `Rol oluşturuldu: ${name} (Seviye ${hierarchyLevel}, ${scopeType})`,
      ipAddress: clientIp,
    });

    const created = db.prepare('SELECT * FROM RoleDefinitions WHERE Id = ?').get(roleId);
    return sendJson(req, res, 201, normalizeRoleDefinition(created));
  }

  // PUT / PATCH / DELETE /api/roles/:id (Patron 100 ONLY; Patron role immutable)
  const roleMatch = pathname.match(/^\/api\/roles\/(\d+)$/);
  if (roleMatch && (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE')) {
    if (!currentUser.isPatron && currentUser.hierarchyLevel < 100) {
      return sendJson(req, res, 403, { message: 'Rol düzenleme/silme yetkisi yalnızca Patron (Seviye 100) rolündedir.' });
    }
    const roleId = parseInt(roleMatch[1], 10);
    const existing = db.prepare('SELECT * FROM RoleDefinitions WHERE Id = ? AND OrganizationId = ?').get(roleId, orgId);
    if (!existing) return sendJson(req, res, 404, { message: 'Rol bulunamadı.' });
    if (Boolean(existing.IsPatron) || Boolean(existing.IsProtected) || Number(existing.HierarchyLevel) === 100) {
      return sendJson(req, res, 400, { message: 'Patron (Seviye 100) rolü sistem tarafından korunur; düzenlenemez veya silinemez.' });
    }

    if (req.method === 'DELETE') {
      const assignedCount = db.prepare('SELECT COUNT(*) AS c FROM Users WHERE OrganizationId = ? AND RoleDefinitionId = ?').get(orgId, roleId).c;
      if (Number(assignedCount) > 0) {
        return sendJson(req, res, 409, { message: `Bu role atanmış ${assignedCount} kullanıcı var. Önce kullanıcıların rolünü değiştiriniz.` });
      }
      db.prepare('DELETE FROM RoleDefinitions WHERE Id = ? AND OrganizationId = ?').run(roleId, orgId);
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        actorHierarchyLevel: currentUser.hierarchyLevel,
        action: 'ROLE_DELETED',
        targetType: 'RoleDefinition',
        targetId: roleId,
        details: `Rol silindi: ${existing.Name}`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 200, { deleted: true, id: roleId });
    }

    const body = await parseBody(req);
    const nextName = typeof body.name === 'string' && body.name.trim().length >= 2 ? body.name.trim().slice(0, 80) : existing.Name;
    let nextLevel = Number(existing.HierarchyLevel);
    if (body.hierarchyLevel !== undefined) {
      const parsed = parseInt(body.hierarchyLevel, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 99) {
        return sendJson(req, res, 400, { message: 'Hiyerarşi seviyesi 1 ile 99 arasında olmalıdır.' });
      }
      nextLevel = parsed;
    }
    const nextScope = body.scopeType !== undefined && ['COMPANY', 'DEPARTMENT', 'TEAM'].includes(String(body.scopeType).toUpperCase())
      ? String(body.scopeType).toUpperCase()
      : existing.ScopeType;
    const nextColor = typeof body.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.color) ? body.color : existing.Color;
    const nextDesc = body.description !== undefined ? String(body.description || '').trim().slice(0, 300) : (existing.Description || '');
    const nextPermsJson = body.defaultPermissions && typeof body.defaultPermissions === 'object'
      ? JSON.stringify({
          canCreateEpic: Boolean(body.defaultPermissions.canCreateEpic),
          canCreateFeature: Boolean(body.defaultPermissions.canCreateFeature),
          canCreateUserStory: Boolean(body.defaultPermissions.canCreateUserStory),
          canCreateSprint: Boolean(body.defaultPermissions.canCreateSprint),
          canManageDependencies: Boolean(body.defaultPermissions.canManageDependencies),
          canViewSubordinateAudit: Boolean(body.defaultPermissions.canViewSubordinateAudit),
        })
      : existing.DefaultPermissionsJson;

    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      db.prepare(`
        UPDATE RoleDefinitions
        SET Name = ?, HierarchyLevel = ?, ScopeType = ?, Color = ?, Description = ?, DefaultPermissionsJson = ?
        WHERE Id = ? AND OrganizationId = ?
      `).run(nextName, nextLevel, nextScope, nextColor, nextDesc, nextPermsJson, roleId, orgId);

      // Sync Users holding this role definition
      const nextLegacyRole = syncLegacyRoleFromLevel(nextLevel, false);
      db.prepare('UPDATE Users SET HierarchyLevel = ?, Role = ? WHERE OrganizationId = ? AND RoleDefinitionId = ?')
        .run(nextLevel, nextLegacyRole, orgId, roleId);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      action: 'ROLE_UPDATED',
      targetType: 'RoleDefinition',
      targetId: roleId,
      details: `Rol güncellendi: ${nextName} (Seviye ${nextLevel}, ${nextScope})`,
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM RoleDefinitions WHERE Id = ?').get(roleId);
    return sendJson(req, res, 200, normalizeRoleDefinition(updated));
  }

  // GET /api/organization/chart — Interactive org chart tree
  if (req.method === 'GET' && pathname === '/api/organization/chart') {
    const orgRow = db.prepare('SELECT Id, Name, Slug, CompanyType, CompanyTypeLabel FROM Organizations WHERE Id = ?').get(orgId);
    const allUsers = db.prepare('SELECT * FROM Users WHERE OrganizationId = ? AND IsActive = 1 ORDER BY HierarchyLevel DESC, FullName ASC').all(orgId);
    const deptRows = db.prepare('SELECT * FROM Departments WHERE OrganizationId = ? AND IsArchived = 0 ORDER BY SortOrder ASC, Name ASC').all(orgId);
    const roleRows = db.prepare('SELECT * FROM RoleDefinitions WHERE OrganizationId = ? ORDER BY HierarchyLevel DESC, Name ASC').all(orgId);
    const deptMap = getUserDepartmentsMap(orgId);
    const roleById = new Map(roleRows.map((r) => [Number(r.Id), normalizeRoleDefinition(r)]));

    const compactUsers = allUsers.map((u) => {
      const rDef = u.RoleDefinitionId ? roleById.get(Number(u.RoleDefinitionId)) : null;
      const lvl = rDef ? rDef.hierarchyLevel : Number(u.HierarchyLevel || (u.Role === 'Patron' ? 100 : u.Role === 'Leader' ? 45 : 25));
      const depts = deptMap.get(Number(u.Id)) || [];
      const gate = canActOnTarget(currentUser, u, 'manage');
      return {
        id: Number(u.Id),
        fullName: u.FullName,
        username: u.Username,
        role: u.Role,
        roleDefinitionId: rDef ? rDef.id : null,
        roleName: rDef ? rDef.name : (u.Role === 'Patron' ? 'Patron' : u.Role === 'Leader' ? 'Takım Lideri' : 'Ekip Üyesi'),
        roleColor: rDef ? rDef.color : '#0078D4',
        hierarchyLevel: lvl,
        scopeType: rDef ? rDef.scopeType : (lvl >= 90 ? 'COMPANY' : lvl >= 60 ? 'DEPARTMENT' : 'TEAM'),
        isPatron: u.Role === 'Patron' || lvl >= 100,
        title: u.Title || '',
        departments: depts,
        canManage: gate.allowed,
      };
    });

    const patrons = compactUsers.filter((u) => u.isPatron || u.hierarchyLevel >= 100);
    const executives = compactUsers.filter((u) => !u.isPatron && u.hierarchyLevel >= 90 && u.hierarchyLevel < 100);
    const departments = deptRows.map((d) => ({
      id: Number(d.Id),
      name: d.Name,
      parentDepartmentId: d.ParentDepartmentId ? Number(d.ParentDepartmentId) : null,
      iconName: d.IconName || 'IconFolder',
      color: d.Color || '#0078D4',
      members: compactUsers
        .filter((u) => !u.isPatron && u.hierarchyLevel < 90 && u.departments.some((ud) => ud.id === Number(d.Id)))
        .sort((a, b) => b.hierarchyLevel - a.hierarchyLevel || a.fullName.localeCompare(b.fullName, 'tr')),
    }));
    const unassigned = compactUsers.filter((u) => !u.isPatron && u.hierarchyLevel < 90 && u.departments.length === 0);

    return sendJson(req, res, 200, {
      organization: orgRow
        ? { id: Number(orgRow.Id), name: orgRow.Name, companyType: orgRow.CompanyType, companyTypeLabel: orgRow.CompanyTypeLabel }
        : null,
      patrons,
      executives,
      departments,
      unassigned,
      roles: roleRows.map(normalizeRoleDefinition),
    });
  }

  // ----------------------------------------------------
  // ORGANIZATION-SCOPED TAGS / TITLES (Etiket / Unvan Sistemi)
  // ----------------------------------------------------
  if (req.method === 'GET' && pathname === '/api/tags') {
    const rows = db.prepare(`
      SELECT t.*,
             COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN ut.UserId END) AS UserCount
      FROM Tags t
      LEFT JOIN UserTags ut ON ut.TagId = t.Id AND ut.OrganizationId = t.OrganizationId
      LEFT JOIN Users u ON u.Id = ut.UserId AND u.OrganizationId = ut.OrganizationId
      WHERE t.OrganizationId = ?
      GROUP BY t.Id
      ORDER BY t.Name ASC, t.Id ASC
    `).all(orgId);
    return sendJson(req, res, 200, rows.map(normalizeTag));
  }

  if (req.method === 'POST' && pathname === '/api/tags') {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Etiket oluşturma yetkiniz bulunmamaktadır.' });
    }
    const body = await parseBody(req);
    const name = typeof body.name === 'string' ? body.name.trim().replace(/^@+/, '') : '';
    const rawColor = typeof body.color === 'string' ? body.color.trim() : '#0078D4';
    const color = VALID_TAG_COLORS.has(rawColor) ? rawColor : '#0078D4';
    if (name.length < 2 || name.length > 40) {
      return sendJson(req, res, 400, { message: 'Etiket adı 2 ile 40 karakter arasında olmalıdır.' });
    }
    const normalizedName = normalizeTagName(name);
    const dup = db
      .prepare('SELECT Id FROM Tags WHERE OrganizationId = ? AND NormalizedName = ?')
      .get(orgId, normalizedName);
    if (dup) {
      return sendJson(req, res, 409, { message: 'Bu etiket organizasyonunuzda zaten mevcut.' });
    }
    const ins = db.prepare(`
      INSERT INTO Tags (OrganizationId, Name, NormalizedName, Color, CreatedByUserId, CreatedAt)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `).run(orgId, name, normalizedName, color, currentUser.id);
    const created = db
      .prepare('SELECT t.*, 0 AS UserCount FROM Tags t WHERE t.Id = ? AND t.OrganizationId = ?')
      .get(Number(ins.lastInsertRowid), orgId);
    return sendJson(req, res, 201, normalizeTag(created));
  }

  const tagDeleteMatch = pathname.match(/^\/api\/tags\/(\d+)$/);
  if (req.method === 'DELETE' && tagDeleteMatch) {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Etiket silme yetkiniz bulunmamaktadır.' });
    }
    const tagId = parseInt(tagDeleteMatch[1], 10);
    const existing = db.prepare('SELECT * FROM Tags WHERE Id = ? AND OrganizationId = ?').get(tagId, orgId);
    if (!existing) {
      return sendJson(req, res, 404, { message: 'Etiket bulunamadı.' });
    }
    db.prepare('DELETE FROM Tags WHERE Id = ? AND OrganizationId = ?').run(tagId, orgId);
    return sendJson(req, res, 200, { ok: true, id: tagId });
  }

  const userTagsMatch = pathname.match(/^\/api\/users\/(\d+)\/tags$/);
  if (req.method === 'PUT' && userTagsMatch) {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Kullanıcı etiketlerini güncelleme yetkiniz yok.' });
    }
    const targetId = parseInt(userTagsMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    if (!target) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    if (currentUser.role === 'Leader' && !canLeaderManageMember(orgId, currentUser, target)) {
      return sendJson(req, res, 403, { message: 'Takım Lideri yalnızca kendi ekibindeki Üye (Member) çalışanların etiketlerini düzenleyebilir.' });
    }
    const body = await parseBody(req);
    const tagIds = Array.isArray(body.tagIds) ? body.tagIds : [];
    const tagResult = setUserTags(orgId, targetId, tagIds, currentUser.id);
    if (tagResult.error) {
      return sendJson(req, res, 400, { message: tagResult.error });
    }
    const oldNames = tagResult.oldTags.map((t) => t.name).join(', ') || '-';
    const newNames = tagResult.newTags.map((t) => t.name).join(', ') || '-';
    if (oldNames !== newNames) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        targetUserId: targetId,
        teamId: target.TeamId ?? null,
        action: 'USER_TAGS_UPDATED',
        targetType: 'User',
        targetId,
        details: `${target.FullName} etiketleri güncellendi: ${oldNames} -> ${newNames}`,
        metadata: {
          targetUserName: target.FullName,
          changes: [{ field: 'tags', label: 'Etiketler / Unvanlar', oldValue: oldNames, newValue: newNames }],
        },
        ipAddress: clientIp,
      });
    }
    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  // ----------------------------------------------------
  // USER MANAGEMENT & AUDIT LOGS (Scoped to OrganizationId)
  // ----------------------------------------------------

  if (req.method === 'GET' && pathname === '/api/users') {
    const scopeParam = String(searchParams.get('scope') || '').toLowerCase();
    // All authenticated users may call ?scope=directory for compact @mention/dependency pickers
    if (scopeParam === 'directory') {
      const rows = db
        .prepare('SELECT Id, Username, FullName, Role, RoleDefinitionId, HierarchyLevel, TeamId, Title, IsActive FROM Users WHERE OrganizationId = ? AND IsActive = 1 ORDER BY HierarchyLevel DESC, FullName ASC')
        .all(orgId);
      const deptMap = getUserDepartmentsMap(orgId);
      const rolesMap = new Map(
        db.prepare('SELECT Id, Name, Color, HierarchyLevel, ScopeType FROM RoleDefinitions WHERE OrganizationId = ?')
          .all(orgId)
          .map((r) => [Number(r.Id), r])
      );
      return sendJson(req, res, 200, rows.map((u) => {
        const rd = u.RoleDefinitionId ? rolesMap.get(Number(u.RoleDefinitionId)) : null;
        return {
          id: Number(u.Id),
          username: u.Username,
          fullName: u.FullName,
          role: u.Role,
          roleDefinitionId: u.RoleDefinitionId ? Number(u.RoleDefinitionId) : null,
          roleName: rd ? rd.Name : u.Role,
          roleColor: rd ? rd.Color : '#0078D4',
          hierarchyLevel: Number(rd ? rd.HierarchyLevel : (u.HierarchyLevel || 25)),
          teamId: u.TeamId ?? null,
          title: u.Title || '',
          departments: deptMap.get(Number(u.Id)) || [],
        };
      }));
    }
    if (!currentUser.isPatron && currentUser.hierarchyLevel < 45 && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Kullanıcı listesini görüntüleme yetkiniz yok.' });
    }
    let rows;
    if (currentUser.isPatron || currentUser.hierarchyLevel >= 100 || currentUser.scopeType === 'COMPANY') {
      rows = db
        .prepare('SELECT * FROM Users WHERE OrganizationId = ? ORDER BY HierarchyLevel DESC, CreatedAt ASC')
        .all(orgId);
    } else {
      const managedIds = getManagedUserIdsForActor(currentUser);
      managedIds.add(Number(currentUser.id));
      const idsArr = Array.from(managedIds);
      const ph = idsArr.map(() => '?').join(',');
      rows = db
        .prepare(`SELECT * FROM Users WHERE OrganizationId = ? AND Id IN (${ph}) ORDER BY HierarchyLevel DESC, CreatedAt ASC`)
        .all(orgId, ...idsArr);
    }
    return sendJson(req, res, 200, rows.map(normalizeUser));
  }

  if (req.method === 'POST' && pathname === '/api/users') {
    if (!currentUser.isPatron && currentUser.hierarchyLevel < 45 && currentUser.role !== 'Leader') {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        actorHierarchyLevel: currentUser.hierarchyLevel,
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
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const email = rawEmail || null;
    const password = typeof body.password === 'string' ? body.password : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const skills = typeof body.skills === 'string' ? body.skills.trim().slice(0, 300) : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
    const requestedRole = typeof body.role === 'string' ? body.role.trim() : 'Member';
    const requestedRoleDefId = body.roleDefinitionId !== null && body.roleDefinitionId !== undefined && body.roleDefinitionId !== ''
      ? parseInt(body.roleDefinitionId, 10)
      : null;
    const requestedTeamId = body.teamId !== null && body.teamId !== undefined && body.teamId !== ''
      ? parseInt(body.teamId, 10)
      : null;
    const incomingTagIds = Array.isArray(body.tagIds) ? body.tagIds : [];
    const incomingDepartments = Array.isArray(body.departments)
      ? body.departments
      : (Array.isArray(body.departmentIds) ? body.departmentIds : (body.departmentId ? [body.departmentId] : []));

    if (fullName.length < 2 || fullName.length > 120) {
      return sendJson(req, res, 400, { message: 'Ad Soyad 2 ile 120 karakter arasında olmalıdır.' });
    }
    if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
      return sendJson(req, res, 400, { message: 'Kullanıcı adı 3-50 karakter olmalı; yalnızca küçük harf, rakam ve . _ - içerebilir.' });
    }
    if (email !== null && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160)) {
      return sendJson(req, res, 400, { message: 'Geçerli bir e-posta adresi giriniz veya boş bırakınız.' });
    }
    const pwError = validatePasswordPolicy(password);
    if (pwError) {
      return sendJson(req, res, 400, { message: pwError });
    }

    if (body.organizationId !== undefined && body.organizationId !== null && Number(body.organizationId) !== orgId) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        actorHierarchyLevel: currentUser.hierarchyLevel,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'User',
        details: `${currentUser.username} farklı bir organizasyona kullanıcı eklemeyi denedi.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: 'Farklı bir organizasyona kullanıcı ekleme yetkiniz bulunmamaktadır.' });
    }

    // Resolve RoleDefinition + HierarchyLevel
    let resolvedRoleDef = null;
    if (requestedRoleDefId) {
      resolvedRoleDef = getRoleDefinitionById(orgId, requestedRoleDefId);
      if (!resolvedRoleDef) {
        return sendJson(req, res, 404, { message: 'Seçilen rol tanımı şirketinizde bulunamadı.' });
      }
    } else if (VALID_ROLES.has(requestedRole)) {
      const codeLookup = requestedRole === 'Patron' ? 'PATRON' : requestedRole === 'Leader' ? 'TEAM_LEADER' : 'MEMBER';
      resolvedRoleDef = db.prepare('SELECT * FROM RoleDefinitions WHERE OrganizationId = ? AND Code = ? LIMIT 1').get(orgId, codeLookup);
    }

    const finalRoleDefId = resolvedRoleDef ? Number(resolvedRoleDef.Id) : null;
    const finalLevel = resolvedRoleDef
      ? Number(resolvedRoleDef.HierarchyLevel)
      : (requestedRole === 'Patron' ? 100 : requestedRole === 'Leader' ? 45 : 25);
    const finalRole = resolvedRoleDef
      ? syncLegacyRoleFromLevel(finalLevel, Boolean(resolvedRoleDef.IsPatron))
      : (VALID_ROLES.has(requestedRole) ? requestedRole : 'Member');

    // Privilege escalation guard: non-Patron can ONLY create roles strictly below their own level
    if (!currentUser.isPatron && currentUser.hierarchyLevel < 100) {
      if (finalLevel >= currentUser.hierarchyLevel) {
        writeAuditLog({
          organizationId: orgId,
          userId: currentUser.id,
          actorRole: currentUser.role,
          actorHierarchyLevel: currentUser.hierarchyLevel,
          targetHierarchyLevel: finalLevel,
          action: 'ACCESS_DENIED',
          targetType: 'User',
          details: `${currentUser.username} (Seviye ${currentUser.hierarchyLevel}), Seviye ${finalLevel} rolünde kullanıcı oluşturmayı denedi.`,
          ipAddress: clientIp,
        });
        return sendJson(req, res, 403, {
          message: `Kendi seviyeniz (${currentUser.hierarchyLevel}) veya üzerindeki bir rolü (${finalLevel}) atayamazsınız.`,
        });
      }
    }

    let finalTeamId = requestedTeamId;
    if (!currentUser.isPatron && currentUser.scopeType === 'TEAM') {
      const managedIds = getLeaderManagedTeamIds(orgId, currentUser);
      if (requestedTeamId !== null && !managedIds.has(Number(requestedTeamId))) {
        return sendJson(req, res, 403, { message: 'Yalnızca kendi yönettiğiniz ekibe kullanıcı ekleyebilir.' });
      }
      finalTeamId = requestedTeamId !== null ? Number(requestedTeamId) : currentUser.teamId;
    } else if (finalRole === 'Patron') {
      finalTeamId = null;
    }

    if (finalTeamId) {
      const teamExists = db.prepare('SELECT Id, LeaderUserId FROM Teams WHERE Id = ? AND OrganizationId = ?').get(finalTeamId, orgId);
      if (!teamExists) {
        return sendJson(req, res, 404, { message: 'Seçilen ekip şirketinizde bulunamadı.' });
      }
    }

    const dupUsername = db.prepare('SELECT Id FROM Users WHERE lower(Username) = ?').get(username);
    if (dupUsername) {
      return sendJson(req, res, 409, { message: 'Bu kullanıcı adı zaten kayıtlı.' });
    }
    if (email !== null) {
      const dupEmail = db.prepare('SELECT Id FROM Users WHERE lower(Email) = ?').get(email);
      if (dupEmail) {
        return sendJson(req, res, 409, { message: 'Bu e-posta adresi zaten kayıtlı.' });
      }
    }

    const limitParsed = body.dailyLimit === undefined
      ? { value: null }
      : parseNullableDailyLimit(body.dailyLimit);
    if (limitParsed.error) {
      return sendJson(req, res, 400, { message: limitParsed.error });
    }
    const dailyLimit = limitParsed.value;

    const pwHash = hashPassword(password);
    const roleDefaultPerms = parseRoleDefaultPerms(resolvedRoleDef) || defaultPermissionsForRole(finalRole, finalLevel);
    const incomingPerms = body.permissions && typeof body.permissions === 'object' ? body.permissions : {};
    const actorPerms = currentUser.permissions || {};

    const resolvePerm = (key) => {
      if (finalRole === 'Patron' || finalLevel >= 100) return true;
      const desired = incomingPerms[key] !== undefined ? Boolean(incomingPerms[key]) : Boolean(roleDefaultPerms[key]);
      if (!currentUser.isPatron && desired && !actorPerms[key]) {
        return false; // Cannot grant a permission the actor lacks
      }
      return desired;
    };

    const canCreateEpic = resolvePerm('canCreateEpic');
    const canCreateFeature = resolvePerm('canCreateFeature');
    const canCreateUserStory = resolvePerm('canCreateUserStory');
    const canCreateSprint = resolvePerm('canCreateSprint');
    const canManageDependencies = resolvePerm('canManageDependencies');
    const canViewSubordinateAudit = resolvePerm('canViewSubordinateAudit');

    let newUserId;
    let assignedTags = [];
    let assignedDepts = [];
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const result = db.prepare(`
        INSERT INTO Users (OrganizationId, TeamId, Username, Email, FullName, Title, Skills, Notes, PasswordHash, Role, RoleDefinitionId, HierarchyLevel, IsActive, MustChangePassword, ProfileCompleted, FailedLoginAttempts, DailyLimit, CreatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, 0, ?, datetime('now'))
      `).run(orgId, finalTeamId, username, email, fullName, title || null, skills || null, notes || null, pwHash, finalRole, finalRoleDefId, finalLevel, dailyLimit);

      newUserId = Number(result.lastInsertRowid);
      db.prepare(`
        INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies, CanViewSubordinateAudit)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        newUserId,
        canCreateEpic ? 1 : 0,
        canCreateFeature ? 1 : 0,
        canCreateUserStory ? 1 : 0,
        canCreateSprint ? 1 : 0,
        canManageDependencies ? 1 : 0,
        canViewSubordinateAudit ? 1 : 0
      );

      if (finalTeamId) {
        db.prepare(`
          INSERT OR IGNORE INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
          VALUES (?, ?, ?, ?, ?, datetime('now'))
        `).run(orgId, finalTeamId, newUserId, finalRole === 'Leader' ? 'Leader' : 'Member', currentUser.id);
        if (finalRole === 'Leader') {
          const teamRow = db.prepare('SELECT LeaderUserId FROM Teams WHERE Id = ? AND OrganizationId = ?').get(finalTeamId, orgId);
          if (teamRow && !teamRow.LeaderUserId) {
            db.prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = ?').run(newUserId, finalTeamId, orgId);
          }
        }
      }

      if (incomingDepartments.length > 0) {
        const deptRes = setUserDepartments(orgId, newUserId, incomingDepartments, currentUser.id);
        if (deptRes.error) {
          db.exec('ROLLBACK;');
          return sendJson(req, res, 400, { message: deptRes.error });
        }
        assignedDepts = deptRes.newDepts;
      }

      if (incomingTagIds.length > 0) {
        const tagRes = setUserTags(orgId, newUserId, incomingTagIds, currentUser.id);
        if (tagRes.error) {
          db.exec('ROLLBACK;');
          return sendJson(req, res, 400, { message: tagRes.error });
        }
        assignedTags = tagRes.newTags;
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const created = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(newUserId, orgId);
    const deptSummary = assignedDepts.map((d) => d.name).join(', ') || '-';
    const tagSummary = assignedTags.map((t) => t.name).join(', ') || '-';
    const roleLabel = resolvedRoleDef ? `${resolvedRoleDef.Name} (Lv ${finalLevel})` : `${finalRole} (Lv ${finalLevel})`;
    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      actorHierarchyLevel: currentUser.hierarchyLevel,
      targetUserId: newUserId,
      targetHierarchyLevel: finalLevel,
      teamId: finalTeamId,
      action: 'USER_CREATED_PENDING',
      targetType: 'User',
      targetId: newUserId,
      details: `${fullName} (@${username}, ${roleLabel}) geçici şifre ile oluşturuldu (profil tamamlama bekliyor). Departman: ${deptSummary}.`,
      metadata: {
        targetUserName: fullName,
        changes: [
          { field: 'role', label: 'Rol', oldValue: null, newValue: roleLabel },
          { field: 'departments', label: 'Departmanlar', oldValue: null, newValue: deptSummary },
          { field: 'dailyLimit', label: 'Günlük Limit', oldValue: null, newValue: formatLimitLabel(dailyLimit) },
          { field: 'tags', label: 'Etiketler', oldValue: null, newValue: tagSummary },
        ],
      },
      ipAddress: clientIp,
    });

    return sendJson(req, res, 201, normalizeUser(created));
  }

  // GET /api/users/:id/memberships — User teams + open WorkItems count per team
  const userMembershipsMatch = pathname.match(/^\/api\/users\/(\d+)\/memberships$/);
  if (req.method === 'GET' && userMembershipsMatch) {
    if (currentUser.role !== 'Patron' && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Üyelik bilgilerini görüntüleme yetkiniz yok.' });
    }
    const targetId = parseInt(userMembershipsMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    if (!target) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    if (target.Id !== currentUser.id && !canActOnTarget(currentUser, target, 'view_user').allowed) {
      return sendJson(req, res, 403, { message: 'Bu kullanıcının ekip bilgilerine erişim yetkiniz yok.' });
    }
    const teams = getUserTeams(orgId, targetId, target.TeamId ?? null).map((t) => ({
      ...t,
      openWorkItemsCount: countUserOpenWorkItemsInTeam(orgId, t.id, targetId),
    }));
    return sendJson(req, res, 200, { userId: targetId, role: target.Role, teams });
  }

  // POST /api/users/:id/teams — M:N Team membership (add | transfer | remove) inside SQL transaction
  const userTeamsMatch = pathname.match(/^\/api\/users\/(\d+)\/teams$/);
  if (req.method === 'POST' && userTeamsMatch) {
    const targetId = parseInt(userTeamsMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    if (!target) {
      return sendJson(req, res, 404, { message: 'Kullanıcı bulunamadı.' });
    }
    const gate = canActOnTarget(currentUser, target, 'manage_teams');
    if (!gate.allowed) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        targetUserId: targetId,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'User',
        targetId,
        details: `${currentUser.username} yetkisiz ekip değişikliği denedi (${target.Username}).`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, gate.status || 403, { message: gate.message });
    }

    const body = await parseBody(req);
    const mode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : 'transfer';
    if (!['add', 'transfer', 'remove'].includes(mode)) {
      return sendJson(req, res, 400, { message: 'Geçersiz işlem modu. add, transfer veya remove olmalıdır.' });
    }

    const sourceTeamId = body.sourceTeamId !== null && body.sourceTeamId !== undefined && body.sourceTeamId !== ''
      ? parseInt(body.sourceTeamId, 10)
      : (target.TeamId !== null ? Number(target.TeamId) : null);
    const targetTeamId = body.targetTeamId !== null && body.targetTeamId !== undefined && body.targetTeamId !== ''
      ? parseInt(body.targetTeamId, 10)
      : null;

    if (mode === 'add' || mode === 'transfer') {
      if (!targetTeamId) {
        return sendJson(req, res, 400, { message: 'Lütfen hedef bir ekip seçiniz.' });
      }
      const targetTeamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId);
      if (!targetTeamRow) {
        return sendJson(req, res, 404, { message: 'Hedef ekip bulunamadı.' });
      }

      if (mode === 'transfer') {
        if (!sourceTeamId) {
          return sendJson(req, res, 400, { message: 'Taşınacak kaynak ekip belirlenemedi.' });
        }
        if (sourceTeamId === targetTeamId) {
          return sendJson(req, res, 400, { message: 'Kaynak ve hedef ekip aynı olamaz.' });
        }
        const sourceTeamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(sourceTeamId, orgId);
        if (!sourceTeamRow) {
          return sendJson(req, res, 404, { message: 'Kaynak ekip bulunamadı.' });
        }
        if (currentUser.role === 'Leader') {
          const managedIds = getLeaderManagedTeamIds(orgId, currentUser);
          if (!managedIds.has(Number(sourceTeamId))) {
            return sendJson(req, res, 403, { message: 'Yalnızca kendi yönettiğiniz ekipten üye taşıyabilirsiniz.' });
          }
        }
        // Prevent silently breaking team leadership via member transfer
        if (sourceTeamRow.LeaderUserId && Number(sourceTeamRow.LeaderUserId) === targetId && currentUser.role !== 'Patron') {
          return sendJson(req, res, 403, { message: 'Ekip lideri transferi yalnızca Patron yetkisiyle yapılabilir.' });
        }

        const openWorkItemsWarningCount = countUserOpenWorkItemsInTeam(orgId, sourceTeamId, targetId);

        db.exec('BEGIN IMMEDIATE TRANSACTION;');
        try {
          db.prepare('DELETE FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?').run(orgId, sourceTeamId, targetId);
          db.prepare(`
            INSERT OR IGNORE INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
            VALUES (?, ?, ?, 'Member', ?, datetime('now'))
          `).run(orgId, targetTeamId, targetId, currentUser.id);
          if (sourceTeamRow.LeaderUserId && Number(sourceTeamRow.LeaderUserId) === targetId) {
            db.prepare('UPDATE Teams SET LeaderUserId = NULL WHERE Id = ? AND OrganizationId = ?').run(sourceTeamId, orgId);
          }
          if (Number(target.TeamId) === Number(sourceTeamId) || !target.TeamId) {
            db.prepare('UPDATE Users SET TeamId = ? WHERE Id = ? AND OrganizationId = ?').run(targetTeamId, targetId, orgId);
          }
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }

        writeAuditLog({
          organizationId: orgId,
          userId: currentUser.id,
          actorRole: currentUser.role,
          targetUserId: targetId,
          teamId: targetTeamId,
          action: 'MEMBER_TEAM_TRANSFERRED',
          targetType: 'User',
          targetId,
          details: `${target.FullName} (${sourceTeamRow.Name} -> ${targetTeamRow.Name}) ekibine taşındı.${openWorkItemsWarningCount > 0 ? ` Eski ekipte ${openWorkItemsWarningCount} açık iş korundu.` : ''}`,
          metadata: {
            targetUserName: target.FullName,
            fromTeamId: sourceTeamId,
            fromTeamName: sourceTeamRow.Name,
            toTeamId: targetTeamId,
            toTeamName: targetTeamRow.Name,
            openWorkItemsCount: openWorkItemsWarningCount,
            changes: [{ field: 'team', label: 'Ekip', oldValue: sourceTeamRow.Name, newValue: targetTeamRow.Name }],
          },
          ipAddress: clientIp,
        });

        const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
        return sendJson(req, res, 200, {
          user: normalizeUser(updated),
          openWorkItemsWarningCount,
          message: openWorkItemsWarningCount > 0
            ? `Üye ${targetTeamRow.Name} ekibine taşındı. Eski ekipte ${openWorkItemsWarningCount} adet açık işi bulunuyor; atamalar korunacak.`
            : `Üye ${targetTeamRow.Name} ekibine taşındı.`,
        });
      }

      // mode === 'add' (Multi-Team M:N)
      const alreadyIn = db
        .prepare('SELECT Id FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?')
        .get(orgId, targetTeamId, targetId);
      if (alreadyIn) {
        return sendJson(req, res, 409, { message: 'Bu kullanıcı zaten seçilen ekibin üyesi.' });
      }

      db.exec('BEGIN IMMEDIATE TRANSACTION;');
      try {
        // Ensure existing primary team is represented in TeamMembers before adding secondary
        if (target.TeamId) {
          db.prepare(`
            INSERT OR IGNORE INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
            VALUES (?, ?, ?, ?, ?, datetime('now'))
          `).run(orgId, target.TeamId, targetId, target.Role === 'Leader' ? 'Leader' : 'Member', currentUser.id);
        }
        db.prepare(`
          INSERT INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
          VALUES (?, ?, ?, 'Member', ?, datetime('now'))
        `).run(orgId, targetTeamId, targetId, currentUser.id);
        if (!target.TeamId) {
          db.prepare('UPDATE Users SET TeamId = ? WHERE Id = ? AND OrganizationId = ?').run(targetTeamId, targetId, orgId);
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        targetUserId: targetId,
        teamId: targetTeamId,
        action: 'MEMBER_TEAM_ADDED',
        targetType: 'User',
        targetId,
        details: `${target.FullName} ek olarak ${targetTeamRow.Name} ekibine dahil edildi.`,
        metadata: {
          targetUserName: target.FullName,
          toTeamId: targetTeamId,
          toTeamName: targetTeamRow.Name,
          changes: [{ field: 'teamAdded', label: 'Ek Ekip', oldValue: 'Yok', newValue: targetTeamRow.Name }],
        },
        ipAddress: clientIp,
      });

      const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
      return sendJson(req, res, 200, {
        user: normalizeUser(updated),
        openWorkItemsWarningCount: 0,
        message: `${target.FullName} ek olarak ${targetTeamRow.Name} ekibine dahil edildi.`,
      });
    }

    // mode === 'remove'
    const removeTeamId = targetTeamId || sourceTeamId;
    if (!removeTeamId) {
      return sendJson(req, res, 400, { message: 'Çıkarılacak ekip belirtilmelidir.' });
    }
    const removeTeamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(removeTeamId, orgId);
    if (!removeTeamRow) {
      return sendJson(req, res, 404, { message: 'Ekip bulunamadı.' });
    }
    if (currentUser.role === 'Leader') {
      const managedIds = getLeaderManagedTeamIds(orgId, currentUser);
      if (!managedIds.has(Number(removeTeamId))) {
        return sendJson(req, res, 403, { message: 'Yalnızca kendi yönettiğiniz ekipten üye çıkarabilirsiniz.' });
      }
    }
    const openWorkItemsWarningCount = countUserOpenWorkItemsInTeam(orgId, removeTeamId, targetId);

    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      db.prepare('DELETE FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?').run(orgId, removeTeamId, targetId);
      if (removeTeamRow.LeaderUserId && Number(removeTeamRow.LeaderUserId) === targetId) {
        db.prepare('UPDATE Teams SET LeaderUserId = NULL WHERE Id = ? AND OrganizationId = ?').run(removeTeamId, orgId);
      }
      if (Number(target.TeamId) === Number(removeTeamId)) {
        syncUserPrimaryTeam(orgId, targetId);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      targetUserId: targetId,
      teamId: removeTeamId,
      action: 'MEMBER_TEAM_REMOVED',
      targetType: 'User',
      targetId,
      details: `${target.FullName}, ${removeTeamRow.Name} ekibinden çıkarıldı.${openWorkItemsWarningCount > 0 ? ` Bu ekipte ${openWorkItemsWarningCount} açık iş korundu.` : ''}`,
      metadata: {
        targetUserName: target.FullName,
        fromTeamId: removeTeamId,
        fromTeamName: removeTeamRow.Name,
        openWorkItemsCount: openWorkItemsWarningCount,
        changes: [{ field: 'teamRemoved', label: 'Ekip Üyeliği', oldValue: removeTeamRow.Name, newValue: 'Çıkarıldı' }],
      },
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, {
      user: normalizeUser(updated),
      openWorkItemsWarningCount,
      message: openWorkItemsWarningCount > 0
        ? `Üye ${removeTeamRow.Name} ekibinden çıkarıldı. Eski ekipte ${openWorkItemsWarningCount} adet açık işi bulunuyor; atamalar korunacak.`
        : `Üye ${removeTeamRow.Name} ekibinden çıkarıldı.`,
    });
  }

  // PUT / PATCH /api/users/:id — Comprehensive user profile, nullable DailyLimit, roleDefinitionId, departments & permissions update
  const userUpdateMatch = pathname.match(/^\/api\/users\/(\d+)$/);
  if ((req.method === 'PUT' || req.method === 'PATCH') && userUpdateMatch) {
    const targetId = parseInt(userUpdateMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ?').get(targetId);
    const gate = canActOnTarget(currentUser, target, 'manage');
    if (!gate.allowed) {
      if (gate.status === 403) {
        writeAuditLog({
          organizationId: orgId,
          userId: currentUser.id,
          actorRole: currentUser.role,
          actorHierarchyLevel: currentUser.hierarchyLevel,
          targetUserId: targetId,
          targetHierarchyLevel: target ? Number(target.HierarchyLevel || 25) : null,
          teamId: currentUser.teamId,
          action: 'ACCESS_DENIED',
          targetType: 'User',
          targetId,
          details: `${currentUser.username} (Lv ${currentUser.hierarchyLevel}) yetkisiz kullanıcı düzenleme denemesi.`,
          ipAddress: clientIp,
        });
      }
      return sendJson(req, res, gate.status || 403, { message: gate.message });
    }

    const body = await parseBody(req);

    // Role & privilege escalation checks are enforced below using RoleDefinitions & HierarchyLevel

    const nextFullName = body.fullName !== undefined ? (typeof body.fullName === 'string' ? body.fullName.trim() : '') : target.FullName;
    if (nextFullName.length < 2 || nextFullName.length > 120) {
      return sendJson(req, res, 400, { message: 'Ad Soyad 2 ile 120 karakter arasında olmalıdır.' });
    }

    let nextUsername = target.Username;
    if (body.username !== undefined) {
      const candidate = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      if (!/^[a-z0-9._-]{3,50}$/.test(candidate)) {
        return sendJson(req, res, 400, { message: 'Kullanıcı adı 3-50 karakter olmalı; yalnızca küçük harf, rakam ve . _ - içerebilir.' });
      }
      if (candidate !== target.Username.toLowerCase()) {
        const dupU = db.prepare('SELECT Id FROM Users WHERE lower(Username) = ? AND Id != ?').get(candidate, targetId);
        if (dupU) return sendJson(req, res, 409, { message: 'Bu kullanıcı adı zaten kullanılıyor.' });
      }
      nextUsername = candidate;
    }

    let nextEmail = target.Email || null;
    if (body.email !== undefined) {
      const rawE = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!rawE) {
        nextEmail = null;
      } else {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawE) || rawE.length > 160) {
          return sendJson(req, res, 400, { message: 'Geçerli bir e-posta adresi giriniz veya boş bırakınız.' });
        }
        const dupE = db.prepare('SELECT Id FROM Users WHERE lower(Email) = ? AND Id != ?').get(rawE, targetId);
        if (dupE) return sendJson(req, res, 409, { message: 'Bu e-posta adresi zaten başka bir kullanıcıda kayıtlı.' });
        nextEmail = rawE;
      }
    }

    const nextPhone = body.phone !== undefined ? (typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : '') : (target.Phone || '');
    const nextBio = body.bio !== undefined ? (typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : '') : (target.Bio || '');
    const nextTitle = body.title !== undefined ? (typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '') : (target.Title || '');
    const nextSkills = body.skills !== undefined ? (typeof body.skills === 'string' ? body.skills.trim().slice(0, 300) : '') : (target.Skills || '');
    const nextNotes = body.notes !== undefined ? (typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '') : (target.Notes || '');

    let nextDailyLimit = target.DailyLimit === null || target.DailyLimit === undefined ? null : Number(target.DailyLimit);
    if (body.dailyLimit !== undefined) {
      const parsed = parseNullableDailyLimit(body.dailyLimit);
      if (parsed.error) return sendJson(req, res, 400, { message: parsed.error });
      nextDailyLimit = parsed.value;
    }

    let nextRole = target.Role;
    let nextRoleDefId = target.RoleDefinitionId ? Number(target.RoleDefinitionId) : null;
    let nextHierarchyLevel = Number(target.HierarchyLevel || (target.Role === 'Patron' ? 100 : target.Role === 'Leader' ? 45 : 25));

    if (body.roleDefinitionId !== undefined) {
      const candidateId = body.roleDefinitionId ? parseInt(body.roleDefinitionId, 10) : null;
      if (candidateId && candidateId !== nextRoleDefId) {
        const rd = getRoleDefinitionById(orgId, candidateId);
        if (!rd) return sendJson(req, res, 404, { message: 'Seçilen rol tanımı bulunamadı.' });
        const rdLevel = Number(rd.HierarchyLevel);
        if (!currentUser.isPatron && rdLevel >= currentUser.hierarchyLevel) {
          return sendJson(req, res, 403, {
            message: `Kendi seviyeniz (${currentUser.hierarchyLevel}) veya üzerindeki bir rolü (${rd.Name} · Lv ${rdLevel}) atayamazsınız.`,
          });
        }
        if ((target.Role === 'Patron' || nextHierarchyLevel >= 100) && rdLevel < 100) {
          if (countActivePatrons(orgId) <= 1) {
            return sendJson(req, res, 400, { message: 'Şirketteki son aktif Patron hesabı başka bir role düşürülemez.' });
          }
        }
        nextRoleDefId = Number(rd.Id);
        nextHierarchyLevel = rdLevel;
        nextRole = syncLegacyRoleFromLevel(rdLevel, Boolean(rd.IsPatron));
      }
    } else if (body.role !== undefined && body.role !== target.Role) {
      const requestedRole = String(body.role).trim();
      if (!VALID_ROLES.has(requestedRole)) {
        return sendJson(req, res, 400, { message: 'Geçersiz rol seçimi.' });
      }
      const reqLevel = requestedRole === 'Patron' ? 100 : requestedRole === 'Leader' ? 45 : 25;
      if (!currentUser.isPatron && reqLevel >= currentUser.hierarchyLevel) {
        return sendJson(req, res, 403, { message: 'Kendi seviyeniz veya üzerindeki bir rolü atayamazsınız.' });
      }
      if (target.Role === 'Patron' && requestedRole !== 'Patron' && countActivePatrons(orgId) <= 1) {
        return sendJson(req, res, 400, { message: 'Şirketteki son aktif Patron hesabı başka bir role düşürülemez.' });
      }
      const mapped = db.prepare('SELECT Id, HierarchyLevel FROM RoleDefinitions WHERE OrganizationId = ? AND Code = ? LIMIT 1')
        .get(orgId, requestedRole === 'Patron' ? 'PATRON' : requestedRole === 'Leader' ? 'TEAM_LEADER' : 'MEMBER');
      nextRole = requestedRole;
      if (mapped) {
        nextRoleDefId = Number(mapped.Id);
        nextHierarchyLevel = Number(mapped.HierarchyLevel);
      } else {
        nextHierarchyLevel = reqLevel;
      }
    }

    let nextIsActive = Boolean(target.IsActive);
    if (body.isActive !== undefined) {
      if (target.Id === currentUser.id && !Boolean(body.isActive)) {
        return sendJson(req, res, 400, { message: 'Kendi hesabınızı devre dışı bırakamazsınız.' });
      }
      if ((target.Role === 'Patron' || Number(target.HierarchyLevel || 0) >= 100) && !Boolean(body.isActive)) {
        if (countActivePatrons(orgId) <= 1) {
          return sendJson(req, res, 400, { message: 'Şirketteki son aktif Patron hesabı pasifleştirilemez.' });
        }
      }
      nextIsActive = Boolean(body.isActive);
    }

    const changes = [];
    if (nextFullName !== target.FullName) {
      changes.push({ field: 'fullName', label: 'Ad Soyad', oldValue: target.FullName, newValue: nextFullName });
    }
    if (nextUsername !== target.Username) {
      changes.push({ field: 'username', label: 'Kullanıcı Adı', oldValue: target.Username, newValue: nextUsername });
    }
    if ((nextEmail || '') !== (target.Email || '')) {
      changes.push({ field: 'email', label: 'E-posta', oldValue: target.Email || '-', newValue: nextEmail || '-' });
    }
    if (nextPhone !== (target.Phone || '')) {
      changes.push({ field: 'phone', label: 'Telefon', oldValue: target.Phone || '-', newValue: nextPhone || '-' });
    }
    if (nextBio !== (target.Bio || '')) {
      changes.push({ field: 'bio', label: 'Biyografi', oldValue: target.Bio ? 'Güncellendi' : '-', newValue: nextBio ? 'Güncellendi' : '-' });
    }
    if (nextTitle !== (target.Title || '')) {
      changes.push({ field: 'title', label: 'Unvan', oldValue: target.Title || '-', newValue: nextTitle || '-' });
    }
    if (nextSkills !== (target.Skills || '')) {
      changes.push({ field: 'skills', label: 'Yetkinlik', oldValue: target.Skills || '-', newValue: nextSkills || '-' });
    }
    if (nextNotes !== (target.Notes || '')) {
      changes.push({ field: 'notes', label: 'Notlar', oldValue: target.Notes ? 'Güncellendi' : '-', newValue: nextNotes ? 'Güncellendi' : '-' });
    }
    const oldLimitNorm = target.DailyLimit === null || target.DailyLimit === undefined ? null : Number(target.DailyLimit);
    if (oldLimitNorm !== nextDailyLimit) {
      changes.push({
        field: 'dailyLimit',
        label: 'Günlük Limit',
        oldValue: formatLimitLabel(oldLimitNorm),
        newValue: formatLimitLabel(nextDailyLimit),
      });
    }
    if (nextRole !== target.Role) {
      changes.push({ field: 'role', label: 'Rol', oldValue: target.Role, newValue: nextRole });
    }
    if (nextIsActive !== Boolean(target.IsActive)) {
      changes.push({
        field: 'isActive',
        label: 'Durum',
        oldValue: target.IsActive ? 'Aktif' : 'Pasif',
        newValue: nextIsActive ? 'Aktif' : 'Pasif',
      });
    }

    let tagsChanged = false;
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      db.prepare(`
        UPDATE Users
        SET FullName = ?, Username = ?, Email = ?, Phone = ?, Bio = ?, Title = ?, Skills = ?, Notes = ?, DailyLimit = ?, Role = ?, RoleDefinitionId = ?, HierarchyLevel = ?, IsActive = ?
        WHERE Id = ? AND OrganizationId = ?
      `).run(
        nextFullName,
        nextUsername,
        nextEmail,
        nextPhone || null,
        nextBio || null,
        nextTitle || null,
        nextSkills || null,
        nextNotes || null,
        nextDailyLimit,
        nextRole,
        nextRoleDefId,
        nextHierarchyLevel,
        nextIsActive ? 1 : 0,
        targetId,
        orgId
      );

      if (body.departments !== undefined || body.departmentIds !== undefined) {
        const deptRes = setUserDepartments(orgId, targetId, body.departments ?? body.departmentIds, currentUser.id);
        if (deptRes.error) {
          db.exec('ROLLBACK;');
          return sendJson(req, res, 400, { message: deptRes.error });
        }
        const oldD = deptRes.oldDepts.map((d) => d.name).join(', ') || '-';
        const newD = deptRes.newDepts.map((d) => d.name).join(', ') || '-';
        if (oldD !== newD) {
          changes.push({ field: 'departments', label: 'Departmanlar', oldValue: oldD, newValue: newD });
        }
      }

      if (body.tagIds !== undefined) {
        const tagRes = setUserTags(orgId, targetId, body.tagIds, currentUser.id);
        if (tagRes.error) {
          db.exec('ROLLBACK;');
          return sendJson(req, res, 400, { message: tagRes.error });
        }
        const oldTagNames = tagRes.oldTags.map((t) => t.name).join(', ') || '-';
        const newTagNames = tagRes.newTags.map((t) => t.name).join(', ') || '-';
        if (oldTagNames !== newTagNames) {
          tagsChanged = true;
          changes.push({ field: 'tags', label: 'Etiketler / Unvanlar', oldValue: oldTagNames, newValue: newTagNames });
        }
      }

      if (!nextIsActive) {
        revokeAllUserRefreshTokens(targetId);
      }

      if (nextRole === 'Member' && target.Role === 'Leader') {
        db.prepare('UPDATE Teams SET LeaderUserId = NULL WHERE OrganizationId = ? AND LeaderUserId = ?').run(orgId, targetId);
        db.prepare("UPDATE TeamMembers SET RoleInTeam = 'Member' WHERE OrganizationId = ? AND UserId = ?").run(orgId, targetId);
      }

      if (body.permissions && typeof body.permissions === 'object' && nextRole === 'Member') {
        const existingPerm = db.prepare('SELECT * FROM UserPermissions WHERE UserId = ?').get(targetId);
        const permDef = [
          ['canCreateEpic', 'CanCreateEpic', 'Epic'],
          ['canCreateFeature', 'CanCreateFeature', 'Feature'],
          ['canCreateUserStory', 'CanCreateUserStory', 'UserStory'],
          ['canCreateSprint', 'CanCreateSprint', 'Sprint'],
          ['canManageDependencies', 'CanManageDependencies', 'Bağımlılık'],
        ];
        const nextP = {};
        for (const [jsKey, colKey, label] of permDef) {
          const oldVal = Boolean(existingPerm && existingPerm[colKey]);
          const newVal = body.permissions[jsKey] !== undefined ? Boolean(body.permissions[jsKey]) : oldVal;
          nextP[jsKey] = newVal;
          if (oldVal !== newVal) {
            changes.push({
              field: jsKey,
              label: `Yetki (${label})`,
              oldValue: oldVal ? 'Açık' : 'Kapalı',
              newValue: newVal ? 'Açık' : 'Kapalı',
            });
          }
        }
        if (existingPerm) {
          db.prepare(`
            UPDATE UserPermissions
            SET CanCreateEpic = ?, CanCreateFeature = ?, CanCreateUserStory = ?, CanCreateSprint = ?, CanManageDependencies = ?
            WHERE UserId = ?
          `).run(
            nextP.canCreateEpic ? 1 : 0,
            nextP.canCreateFeature ? 1 : 0,
            nextP.canCreateUserStory ? 1 : 0,
            nextP.canCreateSprint ? 1 : 0,
            nextP.canManageDependencies ? 1 : 0,
            targetId
          );
        } else {
          db.prepare(`
            INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            targetId,
            nextP.canCreateEpic ? 1 : 0,
            nextP.canCreateFeature ? 1 : 0,
            nextP.canCreateUserStory ? 1 : 0,
            nextP.canCreateSprint ? 1 : 0,
            nextP.canManageDependencies ? 1 : 0
          );
        }
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    if (changes.length > 0) {
      const action = nextRole !== target.Role
        ? 'USER_ROLE_CHANGED'
        : tagsChanged && changes.every((c) => c.field === 'tags')
          ? 'USER_TAGS_UPDATED'
          : 'USER_UPDATED';
      const summaryText = changes.map((c) => `${c.label}: ${c.oldValue ?? '-'} -> ${c.newValue ?? '-'}`).join(' · ');
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        targetUserId: targetId,
        teamId: target.TeamId ?? null,
        action,
        targetType: 'User',
        targetId,
        details: `${nextFullName} güncellendi: ${summaryText}`,
        metadata: { targetUserName: nextFullName, changes },
        ipAddress: clientIp,
      });
    }

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  const userStatusMatch = pathname.match(/^\/api\/users\/(\d+)\/status$/);
  if (req.method === 'PUT' && userStatusMatch) {
    const targetId = parseInt(userStatusMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ?').get(targetId);
    const gate = canActOnTarget(currentUser, target, 'status');
    if (!gate.allowed) {
      return sendJson(req, res, gate.status || 403, { message: gate.message });
    }
    if (target.Id === currentUser.id) {
      return sendJson(req, res, 400, { message: 'Kendi hesabınızı devre dışı bırakamazsınız.' });
    }

    const body = await parseBody(req);
    const isActive = Boolean(body.isActive);
    if (target.Role === 'Patron' && !isActive) {
      const activePatronCount = db
        .prepare("SELECT COUNT(*) AS c FROM Users WHERE OrganizationId = ? AND Role = 'Patron' AND IsActive = 1")
        .get(orgId).c;
      if (Number(activePatronCount) <= 1) {
        return sendJson(req, res, 400, { message: 'Şirketteki son aktif Patron hesabı devre dışı bırakılamaz.' });
      }
    }
    db.prepare('UPDATE Users SET IsActive = ? WHERE Id = ? AND OrganizationId = ?').run(isActive ? 1 : 0, targetId, orgId);
    if (!isActive) {
      revokeAllUserRefreshTokens(targetId);
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      targetUserId: targetId,
      teamId: target.TeamId ?? null,
      action: 'USER_STATUS_CHANGED',
      targetType: 'User',
      targetId,
      details: `${target.FullName} durumu ${isActive ? 'Aktif' : 'Pasif'} yapıldı.`,
      metadata: {
        targetUserName: target.FullName,
        changes: [{ field: 'isActive', label: 'Hesap Durumu', oldValue: target.IsActive ? 'Aktif' : 'Pasif', newValue: isActive ? 'Aktif' : 'Pasif' }],
      },
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  const userResetPwMatch = pathname.match(/^\/api\/users\/(\d+)\/reset-password$/);
  if (req.method === 'POST' && userResetPwMatch) {
    const targetId = parseInt(userResetPwMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ?').get(targetId);
    const gate = canActOnTarget(currentUser, target, 'reset_password');
    if (!gate.allowed) {
      return sendJson(req, res, gate.status || 403, { message: gate.message });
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
      actorRole: currentUser.role,
      targetUserId: targetId,
      teamId: target.TeamId ?? null,
      action: 'USER_TEMP_PASSWORD_RESET',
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
    const targetId = parseInt(userPermMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ?').get(targetId);
    const gate = canActOnTarget(currentUser, target, 'permissions');
    if (!gate.allowed) {
      return sendJson(req, res, gate.status || 403, { message: gate.message });
    }
    if (target.Role === 'Patron' || Number(target.HierarchyLevel || 0) >= 100) {
      return sendJson(req, res, 400, { message: 'Patron rolü zaten tüm yetkilere sahiptir.' });
    }

    const body = await parseBody(req);
    const actorPerms = currentUser.permissions || {};
    const existingPerm = db.prepare('SELECT * FROM UserPermissions WHERE UserId = ?').get(targetId);
    const oldEpic = Boolean(existingPerm && existingPerm.CanCreateEpic);
    const oldFeature = Boolean(existingPerm && existingPerm.CanCreateFeature);
    const oldStory = Boolean(existingPerm && existingPerm.CanCreateUserStory);
    const oldSprint = Boolean(existingPerm && existingPerm.CanCreateSprint);
    const oldDep = Boolean(existingPerm && existingPerm.CanManageDependencies);
    const oldSubAudit = Boolean(existingPerm && existingPerm.CanViewSubordinateAudit);

    const resolveGrant = (key, oldVal) => {
      if (body[key] === undefined) return oldVal;
      const desired = Boolean(body[key]);
      if (!currentUser.isPatron && desired && !actorPerms[key]) {
        return '__FORBIDDEN__';
      }
      return desired;
    };

    const canCreateEpic = resolveGrant('canCreateEpic', oldEpic);
    const canCreateFeature = resolveGrant('canCreateFeature', oldFeature);
    const canCreateUserStory = resolveGrant('canCreateUserStory', oldStory);
    const canCreateSprint = resolveGrant('canCreateSprint', oldSprint);
    const canManageDependencies = resolveGrant('canManageDependencies', oldDep);
    const canViewSubordinateAudit = resolveGrant('canViewSubordinateAudit', oldSubAudit);
    if ([canCreateEpic, canCreateFeature, canCreateUserStory, canCreateSprint, canManageDependencies, canViewSubordinateAudit].includes('__FORBIDDEN__')) {
      return sendJson(req, res, 403, { message: 'Kendi sahip olmadığınız bir yetkiyi başkasına devredemezsiniz.' });
    }

    if (existingPerm) {
      db.prepare(`
        UPDATE UserPermissions
        SET CanCreateEpic = ?, CanCreateFeature = ?, CanCreateUserStory = ?, CanCreateSprint = ?, CanManageDependencies = ?, CanViewSubordinateAudit = ?
        WHERE UserId = ?
      `).run(
        canCreateEpic ? 1 : 0,
        canCreateFeature ? 1 : 0,
        canCreateUserStory ? 1 : 0,
        canCreateSprint ? 1 : 0,
        canManageDependencies ? 1 : 0,
        canViewSubordinateAudit ? 1 : 0,
        targetId
      );
    } else {
      db.prepare(`
        INSERT INTO UserPermissions (UserId, CanCreateEpic, CanCreateFeature, CanCreateUserStory, CanCreateSprint, CanManageDependencies, CanViewSubordinateAudit)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        targetId,
        canCreateEpic ? 1 : 0,
        canCreateFeature ? 1 : 0,
        canCreateUserStory ? 1 : 0,
        canCreateSprint ? 1 : 0,
        canManageDependencies ? 1 : 0,
        canViewSubordinateAudit ? 1 : 0
      );
    }

    const permChanges = [];
    if (oldEpic !== canCreateEpic) permChanges.push({ field: 'canCreateEpic', label: 'Yetki (Epic)', oldValue: oldEpic ? 'Açık' : 'Kapalı', newValue: canCreateEpic ? 'Açık' : 'Kapalı' });
    if (oldFeature !== canCreateFeature) permChanges.push({ field: 'canCreateFeature', label: 'Yetki (Feature)', oldValue: oldFeature ? 'Açık' : 'Kapalı', newValue: canCreateFeature ? 'Açık' : 'Kapalı' });
    if (oldStory !== canCreateUserStory) permChanges.push({ field: 'canCreateUserStory', label: 'Yetki (UserStory)', oldValue: oldStory ? 'Açık' : 'Kapalı', newValue: canCreateUserStory ? 'Açık' : 'Kapalı' });
    if (oldSprint !== canCreateSprint) permChanges.push({ field: 'canCreateSprint', label: 'Yetki (Sprint)', oldValue: oldSprint ? 'Açık' : 'Kapalı', newValue: canCreateSprint ? 'Açık' : 'Kapalı' });
    if (oldDep !== canManageDependencies) permChanges.push({ field: 'canManageDependencies', label: 'Yetki (Bağımlılık)', oldValue: oldDep ? 'Açık' : 'Kapalı', newValue: canManageDependencies ? 'Açık' : 'Kapalı' });
    if (oldSubAudit !== canViewSubordinateAudit) permChanges.push({ field: 'canViewSubordinateAudit', label: 'Yetki (Ast Denetim Kaydı)', oldValue: oldSubAudit ? 'Açık' : 'Kapalı', newValue: canViewSubordinateAudit ? 'Açık' : 'Kapalı' });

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
      actorRole: currentUser.role,
      targetUserId: targetId,
      teamId: target.TeamId ?? null,
      action: 'USER_PERMISSIONS_UPDATED',
      targetType: 'User',
      targetId,
      details: `${target.FullName} izinleri güncellendi: ${grantedFlags.length ? grantedFlags.join(', ') : 'Yok'}.`,
      metadata: { targetUserName: target.FullName, changes: permChanges },
      ipAddress: clientIp,
    });

    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  const userDailyLimitMatch = pathname.match(/^\/api\/users\/(\d+)\/daily-limit$/);
  if ((req.method === 'PATCH' || req.method === 'PUT') && userDailyLimitMatch) {
    const targetId = parseInt(userDailyLimitMatch[1], 10);
    const target = db.prepare('SELECT * FROM Users WHERE Id = ?').get(targetId);
    const gate = canActOnTarget(currentUser, target, 'daily_limit');
    if (!gate.allowed) {
      return sendJson(req, res, gate.status || 403, { message: gate.message });
    }
    const body = await parseBody(req);
    const parsed = parseNullableDailyLimit(body.dailyLimit);
    if (parsed.error) {
      return sendJson(req, res, 400, { message: parsed.error });
    }
    const oldLimit = target.DailyLimit === null || target.DailyLimit === undefined ? null : Number(target.DailyLimit);
    const dailyLimit = parsed.value;
    db.prepare('UPDATE Users SET DailyLimit = ? WHERE Id = ? AND OrganizationId = ?').run(dailyLimit, targetId, orgId);
    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      targetUserId: targetId,
      teamId: target.TeamId ?? null,
      action: 'DAILY_LIMIT_UPDATED',
      targetType: 'User',
      targetId,
      details: `${target.FullName} günlük puan limiti ${formatLimitLabel(oldLimit)} -> ${formatLimitLabel(dailyLimit)} olarak güncellendi.`,
      metadata: {
        targetUserName: target.FullName,
        changes: [{ field: 'dailyLimit', label: 'Günlük Limit', oldValue: formatLimitLabel(oldLimit), newValue: formatLimitLabel(dailyLimit) }],
      },
      ipAddress: clientIp,
    });
    const updated = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetId, orgId);
    return sendJson(req, res, 200, normalizeUser(updated));
  }

  // GET /api/audit-logs/changes?scope=all|leader|assignments|properties|dependencies — Patron OR view_subordinate_audit
  if (req.method === 'GET' && pathname === '/api/audit-logs/changes') {
    if (!currentUser.isPatron && !currentUser.canViewSubordinateAudit) {
      return sendJson(req, res, 403, { message: 'Değişiklik geçmişi paneline yalnızca Patron veya yetkili yöneticiler erişebilir.' });
    }
    const scope = String(searchParams.get('scope') || 'all').toLowerCase();
    const rawLimit = parseInt(searchParams.get('limit') || '80', 10);
    const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 150) : 80;

    let actionSet = AUDIT_CHANGE_ACTIONS;
    if (scope === 'assignments') actionSet = AUDIT_ASSIGNMENT_ACTIONS;
    else if (scope === 'properties') actionSet = AUDIT_PROPERTY_ACTIONS;
    else if (scope === 'dependencies') actionSet = AUDIT_DEPENDENCY_ACTIONS;

    const actionList = Array.from(actionSet).map((a) => `'${a}'`).join(',');
    const actorFilter = scope === 'leader' ? "AND a.ActorRole = 'Leader'" : '';
    const subFilter = currentUser.isPatron
      ? ''
      : 'AND COALESCE(a.ActorHierarchyLevel, 0) < ? AND COALESCE(a.TargetHierarchyLevel, 0) < ?';
    const queryParams = currentUser.isPatron
      ? [orgId, limit]
      : [orgId, currentUser.hierarchyLevel, currentUser.hierarchyLevel, limit];

    const rows = db.prepare(`
      SELECT a.*,
             u.FullName AS UserFullName, u.Username AS UserUsername, u.Role AS UserRole,
             tu.FullName AS TargetFullName, tu.Username AS TargetUsername
      FROM AuditLogs a
      LEFT JOIN Users u ON u.Id = a.UserId
      LEFT JOIN Users tu ON tu.Id = a.TargetUserId
      WHERE a.OrganizationId = ?
        AND a.Action IN (${actionList})
        ${actorFilter}
        ${subFilter}
      ORDER BY a.CreatedAt DESC, a.Id DESC
      LIMIT ?
    `).all(...queryParams);

    const patronRow = db.prepare('SELECT LastSeenAuditAt FROM Users WHERE Id = ? AND OrganizationId = ?').get(currentUser.id, orgId);
    const lastSeenAuditAt = patronRow ? patronRow.LastSeenAuditAt : null;
    const unreadLeaderCount = currentUser.isPatron ? countUnreadLeaderChanges(orgId, currentUser.id) : 0;

    const items = rows.map((r) => {
      const normalized = normalizeAuditLog(r);
      const isUnread =
        normalized.actorRole === 'Leader' &&
        (!lastSeenAuditAt || String(normalized.createdAt) > String(lastSeenAuditAt));
      return { ...normalized, isUnread };
    });

    return sendJson(req, res, 200, {
      scope,
      items,
      unreadLeaderCount,
      lastSeenAuditAt,
    });
  }

  // POST /api/audit-logs/mark-seen — Patron ONLY
  if (req.method === 'POST' && pathname === '/api/audit-logs/mark-seen') {
    if (currentUser.role !== 'Patron') {
      return sendJson(req, res, 403, { message: 'Bu işlem yalnızca Patron yetkisindedir.' });
    }
    db.prepare("UPDATE Users SET LastSeenAuditAt = datetime('now') WHERE Id = ? AND OrganizationId = ?").run(currentUser.id, orgId);
    const updatedPatron = db.prepare('SELECT LastSeenAuditAt FROM Users WHERE Id = ? AND OrganizationId = ?').get(currentUser.id, orgId);
    return sendJson(req, res, 200, {
      ok: true,
      lastSeenAuditAt: updatedPatron ? updatedPatron.LastSeenAuditAt : null,
      unreadLeaderCount: 0,
    });
  }

  if (req.method === 'GET' && pathname === '/api/audit-logs') {
    if (!currentUser.isPatron && !currentUser.canViewSubordinateAudit && currentUser.role !== 'Leader') {
      return sendJson(req, res, 403, { message: 'Denetim kayıtlarını görüntüleme yetkiniz yok.' });
    }
    const rawLimit = parseInt(searchParams.get('limit') || '50', 10);
    const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 50;

    const rows = currentUser.isPatron
      ? db.prepare(`
          SELECT a.*,
                 u.FullName AS UserFullName, u.Username AS UserUsername, u.Role AS UserRole,
                 tu.FullName AS TargetFullName, tu.Username AS TargetUsername
          FROM AuditLogs a
          LEFT JOIN Users u ON u.Id = a.UserId
          LEFT JOIN Users tu ON tu.Id = a.TargetUserId
          WHERE a.OrganizationId = ?
          ORDER BY a.CreatedAt DESC, a.Id DESC
          LIMIT ?
        `).all(orgId, limit)
      : db.prepare(`
          SELECT a.*,
                 u.FullName AS UserFullName, u.Username AS UserUsername, u.Role AS UserRole,
                 tu.FullName AS TargetFullName, tu.Username AS TargetUsername
          FROM AuditLogs a
          LEFT JOIN Users u ON u.Id = a.UserId
          LEFT JOIN Users tu ON tu.Id = a.TargetUserId
          WHERE a.OrganizationId = ?
            AND COALESCE(a.ActorHierarchyLevel, 0) < ?
            AND (a.TeamId = ? OR a.UserId = ? OR a.TargetUserId = ?)
          ORDER BY a.CreatedAt DESC, a.Id DESC
          LIMIT ?
        `).all(orgId, Number(currentUser.hierarchyLevel || 0), currentUser.teamId || -1, currentUser.id, currentUser.id, limit);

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
    let rows;
    if (currentUser.role === 'Patron') {
      rows = db.prepare('SELECT * FROM Teams WHERE OrganizationId = ? ORDER BY CreatedAt ASC, Id ASC').all(orgId);
    } else {
      rows = db.prepare(`
        SELECT DISTINCT t.*
        FROM Teams t
        LEFT JOIN TeamMembers tm ON tm.TeamId = t.Id AND tm.OrganizationId = t.OrganizationId AND tm.UserId = ?
        WHERE t.OrganizationId = ?
          AND (t.LeaderUserId = ? OR tm.UserId = ? OR t.Id = ?)
        ORDER BY t.CreatedAt ASC, t.Id ASC
      `).all(currentUser.id, orgId, currentUser.id, currentUser.id, currentUser.teamId ?? -1);
    }
    return sendJson(req, res, 200, rows.map(normalizeTeam));
  }

  // POST /api/teams/:teamId/leader — Atomic Leadership Assign / Transfer / Swap (Patron ONLY)
  const teamLeaderMatch = pathname.match(/^\/api\/teams\/(\d+)\/leader$/);
  if ((req.method === 'POST' || req.method === 'PUT') && teamLeaderMatch) {
    if (currentUser.role !== 'Patron') {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'Team',
        targetId: teamLeaderMatch[1],
        details: `${currentUser.username} yetkisiz lider atama/transfer denemesi yaptı.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, { message: 'Ekip lideri atama veya transfer etme yetkisi yalnızca Patron rolündedir.' });
    }

    const targetTeamId = parseInt(teamLeaderMatch[1], 10);
    const targetTeam = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId);
    if (!targetTeam) {
      return sendJson(req, res, 404, { message: `ID'si ${targetTeamId} olan ekip bulunamadı.` });
    }

    const body = await parseBody(req);
    const newLeaderUserId = body.newLeaderUserId !== null && body.newLeaderUserId !== undefined && body.newLeaderUserId !== ''
      ? parseInt(body.newLeaderUserId, 10)
      : null;
    const previousLeaderAction = typeof body.previousLeaderAction === 'string' ? body.previousLeaderAction.trim().toLowerCase() : 'demote';
    const previousLeaderTargetTeamId = body.previousLeaderTargetTeamId !== null && body.previousLeaderTargetTeamId !== undefined && body.previousLeaderTargetTeamId !== ''
      ? parseInt(body.previousLeaderTargetTeamId, 10)
      : null;
    const sourceTeamAction = typeof body.sourceTeamAction === 'string' ? body.sourceTeamAction.trim().toLowerCase() : 'leave_empty';
    const sourceTeamReplacementUserId = body.sourceTeamReplacementUserId !== null && body.sourceTeamReplacementUserId !== undefined && body.sourceTeamReplacementUserId !== ''
      ? parseInt(body.sourceTeamReplacementUserId, 10)
      : null;

    if (!newLeaderUserId) {
      // Unassign leader from target team
      if (!targetTeam.LeaderUserId) {
        return sendJson(req, res, 200, { team: normalizeTeam(targetTeam), message: 'Ekibin zaten atanmış bir lideri bulunmuyor.' });
      }
      const prevLeader = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(targetTeam.LeaderUserId, orgId);
      db.exec('BEGIN IMMEDIATE TRANSACTION;');
      try {
        db.prepare('UPDATE Teams SET LeaderUserId = NULL WHERE Id = ? AND OrganizationId = ?').run(targetTeamId, orgId);
        if (prevLeader) {
          db.prepare("UPDATE TeamMembers SET RoleInTeam = 'Member' WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?").run(orgId, targetTeamId, prevLeader.Id);
          const otherLed = db.prepare('SELECT Id FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ?').all(orgId, prevLeader.Id);
          if (otherLed.length === 0 && prevLeader.Role === 'Leader') {
            db.prepare("UPDATE Users SET Role = 'Member' WHERE Id = ? AND OrganizationId = ?").run(prevLeader.Id, orgId);
          }
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        targetUserId: prevLeader ? prevLeader.Id : null,
        teamId: targetTeamId,
        action: 'LEADER_REASSIGNED',
        targetType: 'Team',
        targetId: targetTeamId,
        details: `${targetTeam.Name} ekibi lidersiz bırakıldı.`,
        metadata: {
          fromTeamId: targetTeamId,
          fromTeamName: targetTeam.Name,
          changes: [{ field: 'leader', label: 'Ekip Lideri', oldValue: prevLeader ? prevLeader.FullName : 'Yok', newValue: 'Atanmadı' }],
        },
        ipAddress: clientIp,
      });
      return sendJson(req, res, 200, {
        team: normalizeTeam(db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId)),
        message: `${targetTeam.Name} ekibi lidersiz bırakıldı.`,
      });
    }

    const newLeader = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(newLeaderUserId, orgId);
    if (!newLeader) {
      return sendJson(req, res, 404, { message: 'Lider olarak atanacak kullanıcı şirketinizde bulunamadı.' });
    }
    if (!newLeader.IsActive) {
      return sendJson(req, res, 400, { message: 'Pasif bir kullanıcı ekip lideri olarak atanamaz.' });
    }
    if (newLeader.Role === 'Patron') {
      return sendJson(req, res, 400, { message: 'Patron hesabı bir ekibin LeaderUserId kaydına indirgenemez.' });
    }

    const prevLeaderId = targetTeam.LeaderUserId ? Number(targetTeam.LeaderUserId) : null;
    const prevLeader = prevLeaderId && prevLeaderId !== newLeaderUserId
      ? db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(prevLeaderId, orgId)
      : null;

    if (prevLeader && !['demote', 'swap', 'unassign', 'move'].includes(previousLeaderAction)) {
      return sendJson(req, res, 400, { message: 'Geçersiz mevcut lider çözüm seçeneği.' });
    }

    const sourceLedTeams = db
      .prepare('SELECT * FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ? AND Id != ?')
      .all(orgId, newLeaderUserId, targetTeamId);
    const primarySourceTeam = sourceLedTeams[0] || (newLeader.TeamId && Number(newLeader.TeamId) !== targetTeamId
      ? db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(newLeader.TeamId, orgId)
      : null);

    let moveDestTeam = null;
    if (prevLeader && previousLeaderAction === 'move') {
      if (!previousLeaderTargetTeamId || previousLeaderTargetTeamId === targetTeamId) {
        return sendJson(req, res, 400, { message: 'Önceki liderin taşınacağı farklı bir hedef ekip seçiniz.' });
      }
      moveDestTeam = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(previousLeaderTargetTeamId, orgId);
      if (!moveDestTeam) {
        return sendJson(req, res, 404, { message: 'Önceki lider için seçilen hedef ekip bulunamadı.' });
      }
    }

    let replacementUser = null;
    if (sourceLedTeams.length > 0 && sourceTeamAction === 'assign_replacement') {
      if (!sourceTeamReplacementUserId || sourceTeamReplacementUserId === newLeaderUserId) {
        return sendJson(req, res, 400, { message: 'Kaynak ekip için farklı bir yedek lider seçiniz.' });
      }
      replacementUser = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(sourceTeamReplacementUserId, orgId);
      if (!replacementUser) {
        return sendJson(req, res, 404, { message: 'Seçilen yedek lider şirketinizde bulunamadı.' });
      }
      if (!replacementUser.IsActive || replacementUser.Role === 'Patron') {
        return sendJson(req, res, 400, { message: 'Yedek lider aktif bir Member veya Leader hesabı olmalıdır.' });
      }
    }

    const roleChanges = [];
    let swapUserName = null;
    const prevTeamOldLeaderName = prevLeader ? prevLeader.FullName : 'Atanmadı';

    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      // 1. Handle source team(s) previously led by newLeader
      for (const sTeam of sourceLedTeams) {
        if (prevLeader && previousLeaderAction === 'swap' && primarySourceTeam && Number(sTeam.Id) === Number(primarySourceTeam.Id)) {
          // Will be filled by prevLeader below
          continue;
        }
        if (sourceTeamAction === 'assign_replacement' && replacementUser && primarySourceTeam && Number(sTeam.Id) === Number(primarySourceTeam.Id)) {
          db.prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = ?').run(replacementUser.Id, sTeam.Id, orgId);
          db.prepare(`
            INSERT INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
            VALUES (?, ?, ?, 'Leader', ?, datetime('now'))
            ON CONFLICT (OrganizationId, TeamId, UserId) DO UPDATE SET RoleInTeam = 'Leader'
          `).run(orgId, sTeam.Id, replacementUser.Id, currentUser.id);
          db.prepare("UPDATE Users SET Role = 'Leader', TeamId = ? WHERE Id = ? AND OrganizationId = ?").run(sTeam.Id, replacementUser.Id, orgId);
          if (replacementUser.Role !== 'Leader') {
            roleChanges.push({ userId: replacementUser.Id, name: replacementUser.FullName, oldRole: replacementUser.Role, newRole: 'Leader' });
          }
        } else {
          db.prepare('UPDATE Teams SET LeaderUserId = NULL WHERE Id = ? AND OrganizationId = ?').run(sTeam.Id, orgId);
          db.prepare("UPDATE TeamMembers SET RoleInTeam = 'Member' WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?").run(orgId, sTeam.Id, newLeaderUserId);
        }
      }

      // 2. Handle previous leader of target team (if different user)
      if (prevLeader) {
        if (previousLeaderAction === 'demote') {
          db.prepare("UPDATE TeamMembers SET RoleInTeam = 'Member' WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?").run(orgId, targetTeamId, prevLeader.Id);
          const otherLed = db.prepare('SELECT Id FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ? AND Id != ?').all(orgId, prevLeader.Id, targetTeamId);
          if (otherLed.length === 0 && prevLeader.Role === 'Leader') {
            db.prepare("UPDATE Users SET Role = 'Member' WHERE Id = ? AND OrganizationId = ?").run(prevLeader.Id, orgId);
            roleChanges.push({ userId: prevLeader.Id, name: prevLeader.FullName, oldRole: 'Leader', newRole: 'Member' });
          }
        } else if (previousLeaderAction === 'swap' && primarySourceTeam) {
          swapUserName = prevLeader.FullName;
          db.prepare("UPDATE TeamMembers SET RoleInTeam = 'Member' WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?").run(orgId, targetTeamId, prevLeader.Id);
          db.prepare('DELETE FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?').run(orgId, targetTeamId, prevLeader.Id);
          db.prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = ?').run(prevLeader.Id, primarySourceTeam.Id, orgId);
          db.prepare(`
            INSERT INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
            VALUES (?, ?, ?, 'Leader', ?, datetime('now'))
            ON CONFLICT (OrganizationId, TeamId, UserId) DO UPDATE SET RoleInTeam = 'Leader'
          `).run(orgId, primarySourceTeam.Id, prevLeader.Id, currentUser.id);
          db.prepare("UPDATE Users SET Role = 'Leader', TeamId = ? WHERE Id = ? AND OrganizationId = ?").run(primarySourceTeam.Id, prevLeader.Id, orgId);
        } else if (previousLeaderAction === 'unassign') {
          db.prepare('DELETE FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?').run(orgId, targetTeamId, prevLeader.Id);
          const otherLed = db.prepare('SELECT Id FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ? AND Id != ?').all(orgId, prevLeader.Id, targetTeamId);
          if (otherLed.length === 0 && prevLeader.Role === 'Leader') {
            db.prepare("UPDATE Users SET Role = 'Member' WHERE Id = ? AND OrganizationId = ?").run(prevLeader.Id, orgId);
            roleChanges.push({ userId: prevLeader.Id, name: prevLeader.FullName, oldRole: 'Leader', newRole: 'Member' });
          }
          if (Number(prevLeader.TeamId) === targetTeamId) {
            syncUserPrimaryTeam(orgId, prevLeader.Id);
          }
        } else if (previousLeaderAction === 'move' && moveDestTeam) {
          db.prepare('DELETE FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?').run(orgId, targetTeamId, prevLeader.Id);
          db.prepare(`
            INSERT INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
            VALUES (?, ?, ?, 'Member', ?, datetime('now'))
            ON CONFLICT (OrganizationId, TeamId, UserId) DO UPDATE SET RoleInTeam = 'Member'
          `).run(orgId, moveDestTeam.Id, prevLeader.Id, currentUser.id);
          const otherLed = db.prepare('SELECT Id FROM Teams WHERE OrganizationId = ? AND LeaderUserId = ? AND Id != ?').all(orgId, prevLeader.Id, targetTeamId);
          if (otherLed.length === 0 && prevLeader.Role === 'Leader') {
            db.prepare("UPDATE Users SET Role = 'Member' WHERE Id = ? AND OrganizationId = ?").run(prevLeader.Id, orgId);
            roleChanges.push({ userId: prevLeader.Id, name: prevLeader.FullName, oldRole: 'Leader', newRole: 'Member' });
          }
          if (Number(prevLeader.TeamId) === targetTeamId) {
            db.prepare('UPDATE Users SET TeamId = ? WHERE Id = ? AND OrganizationId = ?').run(moveDestTeam.Id, prevLeader.Id, orgId);
          }
        }
      }

      // 3. Assign new leader to target team & sync TeamMembers
      db.prepare('UPDATE Teams SET LeaderUserId = ? WHERE Id = ? AND OrganizationId = ?').run(newLeaderUserId, targetTeamId, orgId);
      if (newLeader.Role !== 'Leader') {
        db.prepare("UPDATE Users SET Role = 'Leader', TeamId = ? WHERE Id = ? AND OrganizationId = ?").run(targetTeamId, newLeaderUserId, orgId);
        roleChanges.push({ userId: newLeaderUserId, name: newLeader.FullName, oldRole: newLeader.Role, newRole: 'Leader' });
      } else {
        db.prepare('UPDATE Users SET TeamId = ? WHERE Id = ? AND OrganizationId = ?').run(targetTeamId, newLeaderUserId, orgId);
      }

      // Ensure newLeader is removed from old TeamMembers if transferring from source team via swap/reassign
      if (primarySourceTeam && sourceLedTeams.some((s) => Number(s.Id) === Number(primarySourceTeam.Id))) {
        db.prepare('DELETE FROM TeamMembers WHERE OrganizationId = ? AND TeamId = ? AND UserId = ?').run(orgId, primarySourceTeam.Id, newLeaderUserId);
      }
      db.prepare(`
        INSERT INTO TeamMembers (OrganizationId, TeamId, UserId, RoleInTeam, AddedByUserId, JoinedAt)
        VALUES (?, ?, ?, 'Leader', ?, datetime('now'))
        ON CONFLICT (OrganizationId, TeamId, UserId) DO UPDATE SET RoleInTeam = 'Leader'
      `).run(orgId, targetTeamId, newLeaderUserId, currentUser.id);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const changes = [
      {
        field: 'leader',
        label: `${targetTeam.Name} Lideri`,
        oldValue: prevTeamOldLeaderName,
        newValue: newLeader.FullName,
      },
    ];
    if (prevLeader && previousLeaderAction === 'swap' && primarySourceTeam) {
      changes.push({
        field: 'swap',
        label: `${primarySourceTeam.Name} Lideri (Takas)`,
        oldValue: newLeader.FullName,
        newValue: prevLeader.FullName,
      });
    } else if (replacementUser && primarySourceTeam) {
      changes.push({
        field: 'replacement',
        label: `${primarySourceTeam.Name} Yedek Lideri`,
        oldValue: newLeader.FullName,
        newValue: replacementUser.FullName,
      });
    }
    for (const rc of roleChanges) {
      changes.push({
        field: 'role',
        label: `Rol (${rc.name})`,
        oldValue: rc.oldRole,
        newValue: rc.newRole,
      });
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      actorRole: currentUser.role,
      targetUserId: newLeaderUserId,
      teamId: targetTeamId,
      action: 'LEADER_REASSIGNED',
      targetType: 'Team',
      targetId: targetTeamId,
      details: `${targetTeam.Name} ekibinin lideri ${prevTeamOldLeaderName} -> ${newLeader.FullName} olarak güncellendi.${swapUserName ? ` (${swapUserName} ile takas edildi.)` : ''}`,
      metadata: {
        targetUserName: newLeader.FullName,
        fromTeamId: primarySourceTeam ? primarySourceTeam.Id : null,
        fromTeamName: primarySourceTeam ? primarySourceTeam.Name : null,
        toTeamId: targetTeamId,
        toTeamName: targetTeam.Name,
        swapUserName,
        resolution: prevLeader ? previousLeaderAction : null,
        changes,
      },
      ipAddress: clientIp,
    });

    const updatedTeam = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId);
    const updatedUser = db.prepare('SELECT * FROM Users WHERE Id = ? AND OrganizationId = ?').get(newLeaderUserId, orgId);
    return sendJson(req, res, 200, {
      team: normalizeTeam(updatedTeam),
      user: normalizeUser(updatedUser),
      message: `${newLeader.FullName}, ${targetTeam.Name} ekibinin lideri olarak atandı.`,
    });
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

    const depsCheck = validateInlineDependencies(body.dependencies, teamId, orgId, currentUser);
    if (depsCheck.error) {
      return sendJson(req, res, depsCheck.status || 400, { message: depsCheck.error });
    }

    let createdId = null;
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const result = db.prepare(`
        INSERT INTO Sprints (OrganizationId, TeamId, Name, StartDate, EndDate, IsActive, IsClosed, ClosedAt)
        VALUES (?, ?, ?, ?, ?, ?, 0, NULL)
      `).run(orgId, teamId, name, startDate, endDate, isActive);

      createdId = Number(result.lastInsertRowid);

      for (const dep of depsCheck.items) {
        insertDependencyWithNotifications({
          orgId,
          sourceTeam: teamRow,
          sourceWorkItemId: dep.sourceWorkItemId || null,
          sourceSprintId: createdId,
          sourceSprintName: name,
          targetTeamId: dep.targetTeamId,
          targetTeamName: dep.targetTeamName,
          description: dep.description,
          actorUserId: currentUser.id,
          clientIp,
        });
      }

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      teamId,
      action: 'SPRINT_CREATED',
      targetType: 'Sprint',
      targetId: createdId,
      details: `${name} sprinti oluşturuldu${depsCheck.items.length ? ` (${depsCheck.items.length} dış bağımlılık ile)` : ''}.`,
      ipAddress: clientIp,
    });

    const created = db.prepare('SELECT * FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(createdId, orgId);
    return sendJson(req, res, 201, {
      ...normalizeSprint(created),
      createdDependenciesCount: depsCheck.items.length,
    });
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

    const depsCheck = validateInlineDependencies(body.dependencies, teamId, orgId, currentUser);
    if (depsCheck.error) {
      return sendJson(req, res, depsCheck.status || 400, { message: depsCheck.error });
    }

    let createdId = null;
    let sequenceNumber = 1;
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      sequenceNumber = allocateNextSequenceNumber(orgId, teamId, type);
      const result = db.prepare(`
        INSERT INTO WorkItems (OrganizationId, TeamId, SequenceNumber, SprintId, ParentId, Type, Title, Description, ExternalDependency, AcceptanceCriteria, StoryPoints, EstimatedHours, Priority, Status, AssigneeUserId, CreatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(orgId, teamId, sequenceNumber, sprintId, parentId, type, title, description, externalDependency, acceptanceCriteria, storyPoints, estimatedHours, priority, status, assigneeUserId);

      createdId = Number(result.lastInsertRowid);
      const displayCode = formatDisplayCode(type, sequenceNumber);
      recordActivity(createdId, 'Created', 'WorkItem', null, `${displayCode} oluşturuldu (${status}, ${priority})`);

      for (const dep of depsCheck.items) {
        insertDependencyWithNotifications({
          orgId,
          sourceTeam: teamRow,
          sourceWorkItemId: createdId,
          sourceWorkItemDisplay: displayCode,
          sourceWorkItemTitle: title,
          sourceSprintId: sprintId,
          targetTeamId: dep.targetTeamId,
          targetTeamName: dep.targetTeamName,
          description: dep.description,
          actorUserId: currentUser.id,
          clientIp,
        });
      }

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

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

    const depsCheck = validateInlineDependencies(body.dependencies, existing.TeamId, orgId, currentUser);
    if (depsCheck.error) {
      return sendJson(req, res, depsCheck.status || 400, { message: depsCheck.error });
    }

    // ZORUNLU KAPATMA KİLİDİ: Çözülmemiş dış bağımlılığı olan UserStory Closed yapılamaz!
    if (existing.Type === 'UserStory' && status === 'Closed' && existing.Status !== 'Closed') {
      const unresolvedCount = getUnresolvedDependencyCount(id, orgId) + depsCheck.items.length;
      if (unresolvedCount > 0) {
        return sendJson(req, res, 409, {
          message: DEPENDENCY_CLOSE_LOCK_MESSAGE,
        });
      }
    }

    const existingDisplayCode = formatDisplayCode(existing.Type, Number(existing.SequenceNumber || existing.Id));
    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      db.prepare(`
        UPDATE WorkItems
        SET Title = ?, Description = ?, Status = ?, Priority = ?, SprintId = ?, ParentId = ?, ExternalDependency = ?, AcceptanceCriteria = ?, StoryPoints = ?, EstimatedHours = ?, AssigneeUserId = ?
        WHERE Id = ? AND OrganizationId = ?
      `).run(title, description, status, priority, sprintId, parentId, externalDependency, acceptanceCriteria, storyPoints, estimatedHours, assigneeUserId, id, orgId);

      for (const dep of depsCheck.items) {
        insertDependencyWithNotifications({
          orgId,
          sourceTeam: teamRow,
          sourceWorkItemId: id,
          sourceWorkItemDisplay: existingDisplayCode,
          sourceWorkItemTitle: title,
          sourceSprintId: sprintId,
          targetTeamId: dep.targetTeamId,
          targetTeamName: dep.targetTeamName,
          description: dep.description,
          actorUserId: currentUser.id,
          clientIp,
        });
      }

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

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

    const memberRows = getTeamMemberUsers(orgId, teamId, { activeOnly: true });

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
      const periodStories = activeSprint
        ? userStories.filter((s) => s.sprintId === activeSprint.Id)
        : userStories;
      const assignedPoints = periodStories.reduce((sum, s) => sum + (Number(s.storyPoints) || 0), 0);
      const completedPoints = periodStories
        .filter((s) => s.status === 'Closed' && s.unresolvedDependencyCount === 0)
        .reduce((sum, s) => sum + (Number(s.storyPoints) || 0), 0);
      const completionPercent = assignedPoints > 0
        ? Math.min(100, Math.round((completedPoints / assignedPoints) * 100))
        : null;

      const progress = evaluateLowProgressForUser(m);
      const effectiveDailyLimit =
        assignedPoints > 0 && progress.dailyLimit !== null
          ? Math.min(progress.dailyLimit, assignedPoints)
          : 0;

      let dailyStatus = 'Devam Ediyor';
      if (assignedPoints === 0) {
        dailyStatus = 'Atanmış İş Yok';
      } else if (completedPoints >= assignedPoints) {
        dailyStatus = 'Tamamlandı';
      } else if (progress.hasWarning) {
        dailyStatus = 'Uyarı';
      } else if (effectiveDailyLimit > 0 && progress.todayPoints < effectiveDailyLimit) {
        dailyStatus = 'Limit Altında';
      } else if (effectiveDailyLimit > 0) {
        dailyStatus = 'Hedefte';
      } else {
        dailyStatus = 'Devam Ediyor';
      }

      return {
        id: m.Id,
        fullName: m.FullName,
        username: m.Username,
        role: m.Role,
        dailyLimit: progress.dailyLimit,
        effectiveDailyLimit,
        assignedPoints,
        completedPoints,
        completionPercent,
        completedTodayPoints: progress.todayPoints,
        activeStoryCount: openStories.length,
        completedStoryCount: completedStories.length,
        activeSprintPoints: assignedPoints,
        consecutiveBelowLimitDays: progress.consecutiveBelowDays,
        hasLowProgressWarning: progress.hasWarning,
        dailyStatus,
        tags: getUserTags(orgId, m.Id),
        bonusPoints: getUserBonusPoints(orgId, m.Id),
        openStories: openStories.map((s) => ({
          id: s.id,
          sequenceNumber: s.sequenceNumber,
          displayCode: s.displayCode,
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
  // ORGANIZATION-WIDE TRANSPARENCY SUMMARY (Read-Only, Batched, No N+1)
  // ----------------------------------------------------
  if (req.method === 'GET' && pathname === '/api/organizations/transparency-summary') {
    const rawPeriod = String(searchParams.get('period') || searchParams.get('range') || 'active').toLowerCase();
    const period = rawPeriod === '14d' ? '14d' : rawPeriod === '7d' ? '7d' : 'active';

    const orgRow = db.prepare('SELECT Id, Name FROM Organizations WHERE Id = ?').get(orgId);
    if (!orgRow) {
      return sendJson(req, res, 404, { message: 'Organizasyon bulunamadı.' });
    }

    const teamRows = db
      .prepare('SELECT Id, Name, IconColor, LeaderUserId FROM Teams WHERE OrganizationId = ? ORDER BY CreatedAt ASC, Id ASC')
      .all(orgId);

    const userRows = db
      .prepare(
        "SELECT Id, TeamId, FullName, Username, Role, DailyLimit, CreatedAt FROM Users WHERE OrganizationId = ? AND IsActive = 1 ORDER BY CASE Role WHEN 'Leader' THEN 0 ELSE 1 END, FullName ASC"
      )
      .all(orgId);

    const teamMemberRows = db
      .prepare('SELECT TeamId, UserId, RoleInTeam FROM TeamMembers WHERE OrganizationId = ?')
      .all(orgId);

    const userMap = new Map(userRows.map((u) => [Number(u.Id), u]));
    const usersByTeam = new Map();
    const seenByTeam = new Map();
    const addUserToTeam = (tid, u) => {
      const tKey = Number(tid);
      if (!usersByTeam.has(tKey)) {
        usersByTeam.set(tKey, []);
        seenByTeam.set(tKey, new Set());
      }
      if (!seenByTeam.get(tKey).has(Number(u.Id))) {
        seenByTeam.get(tKey).add(Number(u.Id));
        usersByTeam.get(tKey).push(u);
      }
    };
    for (const tm of teamMemberRows) {
      const u = userMap.get(Number(tm.UserId));
      if (u) addUserToTeam(tm.TeamId, u);
    }
    for (const u of userRows) {
      if (u.TeamId) addUserToTeam(u.TeamId, u);
    }

    const openSprintRows = db
      .prepare('SELECT Id, TeamId, Name, IsActive, StartDate FROM Sprints WHERE OrganizationId = ? AND IsClosed = 0 ORDER BY IsActive DESC, StartDate DESC')
      .all(orgId);

    const storyRows = db
      .prepare("SELECT Id, TeamId, SprintId, Status, StoryPoints, AssigneeUserId FROM WorkItems WHERE OrganizationId = ? AND Type = 'UserStory'")
      .all(orgId);

    const unresolvedDepRows = db
      .prepare("SELECT SourceTeamId, SourceWorkItemId FROM WorkItemDependencies WHERE OrganizationId = ? AND Status != 'Resolved'")
      .all(orgId);

    const workdays = getLastNWorkdays(3);
    const todayStr = workdays[0];
    const oldestWorkdayStr = workdays[workdays.length - 1];
    const oldestWorkdayStart = new Date(`${oldestWorkdayStr}T00:00:00Z`).getTime();

    const datePlaceholders = workdays.map(() => '?').join(',');
    const logRows = db
      .prepare(
        `SELECT UserId, Date, CompletedPoints, DailyLimit FROM DailyProgressLogs WHERE OrganizationId = ? AND Date IN (${datePlaceholders})`
      )
      .all(orgId, ...workdays);

    const activeSprintByTeam = new Map();
    for (const s of openSprintRows) {
      if (!activeSprintByTeam.has(s.TeamId)) activeSprintByTeam.set(s.TeamId, s);
    }

    const storiesByTeam = new Map();
    for (const st of storyRows) {
      if (!storiesByTeam.has(st.TeamId)) storiesByTeam.set(st.TeamId, []);
      storiesByTeam.get(st.TeamId).push(st);
    }

    const unresolvedCountByStory = new Map();
    const unresolvedDepsByTeam = new Map();
    for (const d of unresolvedDepRows) {
      unresolvedDepsByTeam.set(d.SourceTeamId, (unresolvedDepsByTeam.get(d.SourceTeamId) || 0) + 1);
      if (d.SourceWorkItemId) {
        unresolvedCountByStory.set(d.SourceWorkItemId, (unresolvedCountByStory.get(d.SourceWorkItemId) || 0) + 1);
      }
    }

    const logsByUserDate = new Map();
    for (const l of logRows) {
      logsByUserDate.set(`${l.UserId}:${l.Date}`, l);
    }

    let orgAssignedPoints = 0;
    let orgCompletedPoints = 0;
    let totalMembers = 0;
    let totalActiveUserStories = 0;
    let totalCompletedUserStories = 0;
    let totalBlockedDependencies = 0;
    let totalOnTrackMembers = 0;
    let totalAttentionMembers = 0;
    let totalNoWorkMembers = 0;

    const orgBonusMap = getOrgBonusPointsMap(orgId);
    const orgTagsMap = getUserTagsMap(orgId);

    const teams = teamRows.map((team) => {
      const teamUsers = usersByTeam.get(team.Id) || [];
      const teamStoriesAll = storiesByTeam.get(team.Id) || [];
      const activeSprint = activeSprintByTeam.get(team.Id) || null;
      const scopedStories = period === 'active' && activeSprint
        ? teamStoriesAll.filter((s) => s.SprintId === activeSprint.Id)
        : teamStoriesAll;

      const storiesByUser = new Map();
      for (const s of scopedStories) {
        if (s.AssigneeUserId) {
          if (!storiesByUser.has(s.AssigneeUserId)) storiesByUser.set(s.AssigneeUserId, []);
          storiesByUser.get(s.AssigneeUserId).push(s);
        }
      }

      let teamAssignedPoints = 0;
      let teamCompletedPoints = 0;
      let teamBonusPoints = 0;
      let onTrackMembersCount = 0;
      let attentionMembersCount = 0;
      let noWorkMembersCount = 0;

      for (const m of teamUsers) {
        teamBonusPoints += Number(orgBonusMap.get(Number(m.Id)) || 0);
        const periodStories = storiesByUser.get(m.Id) || [];
        const assignedPoints = periodStories.reduce((sum, s) => sum + Math.max(0, Number(s.StoryPoints) || 0), 0);
        const completedPoints = periodStories
          .filter((s) => s.Status === 'Closed' && (unresolvedCountByStory.get(s.Id) || 0) === 0)
          .reduce((sum, s) => sum + Math.max(0, Number(s.StoryPoints) || 0), 0);

        const hasConfiguredLimit = m.DailyLimit !== null && m.DailyLimit !== undefined && Number(m.DailyLimit) > 0;
        const configuredLimit = hasConfiguredLimit ? Number(m.DailyLimit) : null;
        const effectiveLimit = assignedPoints > 0 && configuredLimit !== null ? Math.min(configuredLimit, assignedPoints) : 0;
        const todayLog = logsByUserDate.get(`${m.Id}:${todayStr}`);
        const todayPoints = todayLog ? Math.max(0, Number(todayLog.CompletedPoints) || 0) : 0;

        const hasAllThree = workdays.every((d) => logsByUserDate.has(`${m.Id}:${d}`));
        const createdAtMs = m.CreatedAt ? Date.parse(String(m.CreatedAt).includes('T') ? m.CreatedAt : `${String(m.CreatedAt).replace(' ', 'T')}Z`) : Date.now();
        const userExistedFullWindow = Number.isFinite(createdAtMs) && createdAtMs <= oldestWorkdayStart;
        const allThreeBelow = configuredLimit !== null && workdays.every((d) => {
          const entry = logsByUserDate.get(`${m.Id}:${d}`);
          if (entry) {
            const entryLimit = Number(entry.DailyLimit) > 0 ? Number(entry.DailyLimit) : configuredLimit;
            return (Number(entry.CompletedPoints) || 0) < Math.min(entryLimit, assignedPoints);
          }
          return userExistedFullWindow;
        });
        const isWarning = assignedPoints > 0
          && configuredLimit !== null
          && completedPoints < assignedPoints
          && m.Role !== 'Patron'
          && (hasAllThree || userExistedFullWindow)
          && allThreeBelow;

        if (assignedPoints === 0) {
          noWorkMembersCount += 1;
        } else if (completedPoints >= assignedPoints) {
          onTrackMembersCount += 1;
        } else if (isWarning) {
          attentionMembersCount += 1;
        } else if (effectiveLimit > 0 && todayPoints >= effectiveLimit) {
          onTrackMembersCount += 1;
        }

        teamAssignedPoints += assignedPoints;
        teamCompletedPoints += completedPoints;
      }

      const completionRate = teamAssignedPoints > 0
        ? Math.min(100, Math.round((teamCompletedPoints / teamAssignedPoints) * 100))
        : null;
      const statusLabel = teamAssignedPoints === 0
        ? 'Atanmış İş Yok'
        : teamCompletedPoints >= teamAssignedPoints
          ? 'Tamamlandı'
          : 'Aktif';

      const activeUserStoriesCount = scopedStories.filter((s) => s.Status !== 'Closed').length;
      const completedUserStoriesCount = scopedStories.filter((s) => s.Status === 'Closed').length;
      const blockedDependenciesCount = unresolvedDepsByTeam.get(team.Id) || 0;
      const leaderByCol = team.LeaderUserId ? userMap.get(Number(team.LeaderUserId)) : null;
      const leader = leaderByCol || teamUsers.find((u) => u.Role === 'Leader') || null;
      const leaderName = leader ? (leader.FullName || leader.Username) : null;
      const isOwnTeam = Boolean(currentUser.teamId && Number(currentUser.teamId) === Number(team.Id));

      orgAssignedPoints += teamAssignedPoints;
      orgCompletedPoints += teamCompletedPoints;
      totalMembers += teamUsers.length;
      totalActiveUserStories += activeUserStoriesCount;
      totalCompletedUserStories += completedUserStoriesCount;
      totalBlockedDependencies += blockedDependenciesCount;
      totalOnTrackMembers += onTrackMembersCount;
      totalAttentionMembers += attentionMembersCount;
      totalNoWorkMembers += noWorkMembersCount;

      return {
        teamId: team.Id,
        teamName: team.Name,
        color: team.IconColor || '#0078D4',
        memberCount: teamUsers.length,
        activeSprintName: activeSprint ? activeSprint.Name : null,
        totalAssignedPoints: teamAssignedPoints,
        totalCompletedPoints: teamCompletedPoints,
        totalBonusPoints: teamBonusPoints,
        completionRate,
        statusLabel,
        activeUserStoriesCount,
        completedUserStoriesCount,
        blockedDependenciesCount,
        onTrackMembersCount,
        attentionMembersCount,
        noWorkMembersCount,
        leaderName,
        leaderTags: leader ? (orgTagsMap.get(Number(leader.Id)) || []) : [],
        isOwnTeam,
      };
    });

    const orgBonusPointsTotal = Array.from(orgBonusMap.values()).reduce((sum, v) => sum + Number(v || 0), 0);
    const orgCompletionRate = orgAssignedPoints > 0
      ? Math.min(100, Math.round((orgCompletedPoints / orgAssignedPoints) * 100))
      : null;

    return sendJson(req, res, 200, {
      organizationId: orgRow.Id,
      organizationName: orgRow.Name,
      period,
      kpis: {
        totalTeams: teams.length,
        totalMembers,
        orgAssignedPoints,
        orgCompletedPoints,
        orgBonusPointsTotal,
        orgCompletionRate,
        totalActiveUserStories,
        totalCompletedUserStories,
        totalBlockedDependencies,
        onTrackMembersCount: totalOnTrackMembers,
        attentionMembersCount: totalAttentionMembers,
        noWorkMembersCount: totalNoWorkMembers,
      },
      teams,
    });
  }

  // ----------------------------------------------------
  // TEAM TRANSPARENCY SUMMARY (KPIs + CHARTS + TREND)
  // Same-organization users may view any team's read-only summary; cross-org returns 404.
  // ----------------------------------------------------
  const teamTransparencyMatch = pathname.match(/^\/api\/teams\/(\d+)\/transparency-summary$/);
  if (req.method === 'GET' && teamTransparencyMatch) {
    const teamId = parseInt(teamTransparencyMatch[1], 10);
    const teamRow = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(teamId, orgId);
    if (!teamRow) {
      return sendJson(req, res, 404, { message: `ID'si ${teamId} olan ekip bulunamadı.` });
    }
    const hasTeamAccess = canAccessTeam(currentUser, teamRow);
    const isOwnTeam = Boolean(currentUser.teamId && Number(currentUser.teamId) === teamId);

    const rawRange = String(searchParams.get('period') || searchParams.get('range') || 'sprint').toLowerCase();
    const range = rawRange === '14d' ? '14d' : rawRange === '7d' ? '7d' : 'sprint';
    const trendDaysCount = range === '14d' ? 14 : 7;

    if (hasTeamAccess) {
      evaluateLowProgressForTeam(orgId, teamId);
    }

    const memberRows = getTeamMemberUsers(orgId, teamId, { activeOnly: true });

    const activeSprint = db
      .prepare('SELECT * FROM Sprints WHERE OrganizationId = ? AND TeamId = ? AND IsClosed = 0 ORDER BY IsActive DESC, StartDate DESC LIMIT 1')
      .get(orgId, teamId);

    const teamStories = db
      .prepare("SELECT * FROM WorkItems WHERE OrganizationId = ? AND TeamId = ? AND Type = 'UserStory' ORDER BY Id DESC")
      .all(orgId, teamId);

    const normalizedStories = teamStories.map(normalizeWorkItem);
    const scopedStories = range === 'sprint' && activeSprint
      ? normalizedStories.filter((s) => s.sprintId === activeSprint.Id)
      : normalizedStories;

    const statusBreakdown = {
      New: 0,
      Undone: 0,
      Testing: 0,
      Blocked: 0,
      Closed: 0,
    };
    for (const s of scopedStories) {
      if (Object.prototype.hasOwnProperty.call(statusBreakdown, s.status)) {
        statusBreakdown[s.status] += 1;
      }
    }

    const storiesByUser = new Map();
    const scopedByUser = new Map();
    let unassignedOpenStoriesCount = 0;

    for (const s of normalizedStories) {
      if (s.assigneeUserId) {
        if (!storiesByUser.has(s.assigneeUserId)) storiesByUser.set(s.assigneeUserId, []);
        storiesByUser.get(s.assigneeUserId).push(s);
      } else if (s.status !== 'Closed') {
        unassignedOpenStoriesCount += 1;
      }
    }

    for (const s of scopedStories) {
      if (s.assigneeUserId) {
        if (!scopedByUser.has(s.assigneeUserId)) scopedByUser.set(s.assigneeUserId, []);
        scopedByUser.get(s.assigneeUserId).push(s);
      }
    }

    let totalAssignedPoints = 0;
    let totalCompletedPoints = 0;
    let onTrackMembersCount = 0;
    let attentionMembersCount = 0;
    let noWorkMembersCount = 0;
    let teamDailyTargetPoints = 0;

    const members = memberRows.map((m) => {
      const userAllStories = storiesByUser.get(m.Id) || [];
      const periodStories = scopedByUser.get(m.Id) || [];
      const openStories = periodStories.filter((s) => s.status !== 'Closed');
      const completedStories = periodStories.filter((s) => s.status === 'Closed');
      const assignedPoints = periodStories.reduce((sum, s) => sum + Math.max(0, Number(s.storyPoints) || 0), 0);
      const completedPoints = periodStories
        .filter((s) => s.status === 'Closed' && s.unresolvedDependencyCount === 0)
        .reduce((sum, s) => sum + Math.max(0, Number(s.storyPoints) || 0), 0);
      const completionRate = assignedPoints > 0
        ? Math.min(100, Math.round((completedPoints / assignedPoints) * 100))
        : null;
      const blockedDependenciesCount = periodStories.reduce(
        (sum, s) => sum + Math.max(0, Number(s.unresolvedDependencyCount) || 0),
        0
      );

      const progress = evaluateLowProgressForUser(m);
      const effectiveLimit = assignedPoints > 0 && progress.dailyLimit !== null ? Math.min(progress.dailyLimit, assignedPoints) : 0;

      let statusLabel = 'İlerliyor';
      if (assignedPoints === 0) {
        statusLabel = 'Atanmış İş Yok';
        noWorkMembersCount += 1;
      } else if (completedPoints >= assignedPoints) {
        statusLabel = 'Tamamlandı';
        onTrackMembersCount += 1;
      } else if (progress.hasWarning) {
        statusLabel = 'Dikkat';
        attentionMembersCount += 1;
      } else if (effectiveLimit > 0 && progress.todayPoints >= effectiveLimit) {
        statusLabel = 'Hedefte';
        onTrackMembersCount += 1;
      } else {
        statusLabel = 'İlerliyor';
      }

      totalAssignedPoints += assignedPoints;
      totalCompletedPoints += completedPoints;
      teamDailyTargetPoints += effectiveLimit;

      const storyDto = (s) => ({
        id: s.id,
        sequenceNumber: s.sequenceNumber,
        displayCode: s.displayCode,
        title: s.title,
        status: s.status,
        priority: s.priority,
        storyPoints: s.storyPoints ?? 0,
        sprintId: s.sprintId,
        unresolvedDependencyCount: s.unresolvedDependencyCount ?? 0,
      });

      const isDesignatedLeader = Boolean(teamRow.LeaderUserId && Number(teamRow.LeaderUserId) === Number(m.Id));
      const userTeams = getUserTeams(orgId, m.Id, m.TeamId ?? null);
      const userTags = getUserTags(orgId, m.Id);
      const userBonusPoints = getUserBonusPoints(orgId, m.Id);

      return {
        id: m.Id,
        userId: m.Id,
        teamId: m.TeamId,
        teams: userTeams,
        tags: userTags,
        bonusPoints: userBonusPoints,
        isTeamLeader: isDesignatedLeader,
        fullName: m.FullName,
        username: m.Username,
        title: m.Title || '',
        skills: m.Skills || '',
        notes: m.Notes || '',
        role: m.Role,
        dailyLimit: progress.dailyLimit,
        effectiveLimit,
        effectiveDailyLimit: effectiveLimit,
        lastModified: currentUser.role === 'Patron' ? getLastModifierForUser(orgId, m.Id) : null,
        permissions: getUserPermissionsRow(m.Id, m.Role),
        assignedPoints,
        completedPoints,
        completionRate,
        completionPercent: completionRate,
        completedTodayPoints: progress.todayPoints,
        statusLabel,
        dailyStatus: statusLabel,
        hasLowProgressWarning: progress.hasWarning,
        activeStories: openStories.length,
        activeStoryCount: openStories.length,
        completedStories: completedStories.length,
        completedStoryCount: completedStories.length,
        blockedDependenciesCount,
        openStories: openStories.map(storyDto),
        recentStories: (periodStories.length > 0 ? periodStories : userAllStories).slice(0, 4).map(storyDto),
      };
    });

    const totalBonusPoints = members.reduce((sum, m) => sum + Number(m.bonusPoints || 0), 0);
    const overallCompletionRate = totalAssignedPoints > 0
      ? Math.min(100, Math.round((totalCompletedPoints / totalAssignedPoints) * 100))
      : null;
    const activeUserStoriesCount = scopedStories.filter((s) => s.status !== 'Closed').length;
    const blockedStoriesCount = scopedStories.filter(
      (s) => s.status === 'Blocked' || (Number(s.unresolvedDependencyCount) || 0) > 0
    ).length;
    const assignedMembersCount = members.filter((m) => m.assignedPoints > 0).length;

    const workdays = getLastNWorkdays(trendDaysCount);
    const memberIds = memberRows.map((m) => m.Id);
    const trendTotals = new Map();
    if (memberIds.length > 0 && workdays.length > 0) {
      const userPlaceholders = memberIds.map(() => '?').join(',');
      const datePlaceholders = workdays.map(() => '?').join(',');
      const trendRows = db
        .prepare(`
          SELECT Date, SUM(CompletedPoints) AS CompletedPoints
          FROM DailyProgressLogs
          WHERE OrganizationId = ?
            AND UserId IN (${userPlaceholders})
            AND Date IN (${datePlaceholders})
          GROUP BY Date
        `)
        .all(orgId, ...memberIds, ...workdays);
      for (const r of trendRows) {
        trendTotals.set(r.Date, Math.max(0, Number(r.CompletedPoints || 0)));
      }
    }

    const progressTrend = workdays.map((isoDate) => {
      const dt = new Date(`${isoDate}T00:00:00Z`);
      const label = Number.isNaN(dt.getTime())
        ? isoDate
        : dt.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', timeZone: 'UTC' });
      return {
        date: isoDate,
        label,
        completedPoints: trendTotals.get(isoDate) || 0,
        targetPoints: teamDailyTargetPoints,
      };
    });
    const hasTrendActivity = progressTrend.some((p) => p.completedPoints > 0);

    return sendJson(req, res, 200, {
      teamId,
      teamName: teamRow.Name,
      color: teamRow.IconColor || '#0078D4',
      isReadOnly: !hasTeamAccess,
      isOwnTeam,
      range,
      dailyDate: getIsoDateStr(),
      activeSprint: activeSprint
        ? {
            id: activeSprint.Id,
            name: activeSprint.Name,
            startDate: activeSprint.StartDate,
            endDate: activeSprint.EndDate,
            isActive: Boolean(activeSprint.IsActive),
          }
        : null,
      kpis: {
        totalAssignedPoints,
        totalCompletedPoints,
        totalBonusPoints,
        overallCompletionRate,
        activeUserStoriesCount,
        testingStoriesCount: statusBreakdown.Testing,
        undoneStoriesCount: statusBreakdown.Undone,
        blockedStoriesCount,
        onTrackMembersCount,
        attentionMembersCount,
        noWorkMembersCount,
        assignedMembersCount,
        unassignedOpenStoriesCount,
      },
      statusBreakdown,
      members,
      progressTrend,
      hasTrendActivity,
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
      SELECT DISTINCT d.*,
        w.SequenceNumber AS SourceWorkItemSequenceNumber,
        w.Title AS SourceWorkItemTitle,
        w.Type AS SourceWorkItemType,
        w.Status AS SourceWorkItemStatus,
        sp.Name AS SourceSprintName,
        st.Name AS SourceTeamName,
        st.IconColor AS SourceTeamColor,
        tt.Name AS TargetTeamName,
        tt.IconColor AS TargetTeamColor,
        tu.FullName AS TargetUserName,
        td.Name AS TargetDepartmentName,
        td.Color AS TargetDepartmentColor,
        tr.Name AS TargetRoleName,
        tr.Color AS TargetRoleColor,
        tg.Name AS TargetTagName,
        tg.Color AS TargetTagColor,
        ru.FullName AS ResolvedByName
      FROM WorkItemDependencies d
      LEFT JOIN WorkItems w ON w.Id = d.SourceWorkItemId AND w.OrganizationId = d.OrganizationId
      LEFT JOIN Sprints sp ON sp.Id = d.SourceSprintId AND sp.OrganizationId = d.OrganizationId
      INNER JOIN Teams st ON st.Id = d.SourceTeamId AND st.OrganizationId = d.OrganizationId
      LEFT JOIN Teams tt ON tt.Id = d.TargetTeamId AND tt.OrganizationId = d.OrganizationId
      LEFT JOIN Departments td ON td.Id = d.TargetDepartmentId AND td.OrganizationId = d.OrganizationId
      LEFT JOIN RoleDefinitions tr ON tr.Id = d.TargetRoleDefinitionId AND tr.OrganizationId = d.OrganizationId
      LEFT JOIN Users tu ON tu.Id = d.TargetUserId AND tu.OrganizationId = d.OrganizationId
      LEFT JOIN Tags tg ON tg.Id = d.TargetTagId AND tg.OrganizationId = d.OrganizationId
      LEFT JOIN Users ru ON ru.Id = d.ResolvedByUserId AND ru.OrganizationId = d.OrganizationId
      LEFT JOIN DependencyRecipients dr ON dr.DependencyId = d.Id AND dr.OrganizationId = d.OrganizationId
    `;

    const orderBy = `ORDER BY CASE d.Status WHEN 'Pending' THEN 0 WHEN 'InProgress' THEN 1 WHEN 'Rejected' THEN 2 ELSE 3 END, d.CreatedAt DESC`;

    const incomingRows = currentUser.isPatron || currentUser.role === 'Patron'
      ? db.prepare(`
          ${baseSelect}
          WHERE d.OrganizationId = ?
            AND (d.TargetTeamId = ? OR d.TargetMode IN ('DEPARTMENT', 'ROLE', 'TAG', 'USER'))
          ${orderBy}
        `).all(orgId, teamId)
      : db.prepare(`
          ${baseSelect}
          WHERE d.OrganizationId = ?
            AND (
              (d.TargetMode = 'TEAM' AND d.TargetTeamId = ?)
              OR (d.TargetMode = 'USER' AND (d.TargetUserId = ? OR dr.UserId = ?))
              OR (d.TargetMode IN ('TAG', 'DEPARTMENT', 'ROLE') AND dr.UserId = ?)
            )
          ${orderBy}
        `).all(orgId, teamId, currentUser.id, currentUser.id, currentUser.id);

    const outgoingRows = db
      .prepare(`${baseSelect} WHERE d.OrganizationId = ? AND d.SourceTeamId = ? ${orderBy}`)
      .all(orgId, teamId);

    return sendJson(req, res, 200, {
      incoming: incomingRows.map((r) => normalizeDependency(r, currentUser.id)),
      outgoing: outgoingRows.map((r) => normalizeDependency(r, currentUser.id)),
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
    const rawMode = String(body.targetMode || 'TEAM').trim().toUpperCase();
    const targetMode = ['TEAM', 'DEPARTMENT', 'USER', 'ROLE', 'TAG'].includes(rawMode) ? rawMode : 'TEAM';
    const description = typeof body.description === 'string' ? body.description.trim() : '';

    if (description.length < 1) {
      return sendJson(req, res, 400, { message: DEPENDENCY_DESCRIPTION_REQUIRED_MESSAGE });
    }
    if (description.length > 1000) {
      return sendJson(req, res, 400, { message: DEPENDENCY_DESCRIPTION_MAX_MESSAGE });
    }

    const isSharedPoolMode = targetMode === 'TAG' || targetMode === 'DEPARTMENT' || targetMode === 'ROLE';
    const parsedBase = body.basePoints !== undefined && body.basePoints !== '' ? parseInt(body.basePoints, 10) : 2;
    const basePoints = Number.isInteger(parsedBase) && parsedBase >= 0 && parsedBase <= 50 ? parsedBase : 2;
    const defaultBonus = isSharedPoolMode ? 1 : 0;
    const parsedBonus = body.bonusPoints !== undefined && body.bonusPoints !== '' ? parseInt(body.bonusPoints, 10) : defaultBonus;
    const bonusPoints = isSharedPoolMode && Number.isInteger(parsedBonus) && parsedBonus >= 0 && parsedBonus <= 50
      ? parsedBonus
      : defaultBonus;

    let targetTeamId = null;
    let targetTeamName = null;
    let targetDepartmentId = null;
    let targetRoleDefinitionId = null;
    let targetUserId = null;
    let targetTagId = null;
    let snapshotUserIds = [];
    let notifyLabel = '';

    if (targetMode === 'TEAM') {
      targetTeamId = parseInt(body.targetTeamId, 10);
      if (!targetTeamId) {
        return sendJson(req, res, 400, { message: 'Hedef birim (targetTeamId) seçilmelidir.' });
      }
      if (targetTeamId === Number(item.TeamId)) {
        return sendJson(req, res, 400, { message: 'Bağımlılık aynı ekibe değil farklı bir birime tanımlanmalıdır.' });
      }
      const targetTeam = db.prepare('SELECT * FROM Teams WHERE Id = ? AND OrganizationId = ?').get(targetTeamId, orgId);
      if (!targetTeam) {
        return sendJson(req, res, 404, { message: 'Seçilen hedef birim şirketinizde bulunamadı.' });
      }
      targetTeamName = targetTeam.Name;
      notifyLabel = targetTeam.Name;
    } else if (targetMode === 'DEPARTMENT') {
      targetDepartmentId = parseInt(body.targetDepartmentId, 10);
      if (!targetDepartmentId) {
        return sendJson(req, res, 400, { message: 'Hedef departman (targetDepartmentId) seçilmelidir.' });
      }
      const targetDept = db.prepare('SELECT Id, Name FROM Departments WHERE Id = ? AND OrganizationId = ? AND IsArchived = 0').get(targetDepartmentId, orgId);
      if (!targetDept) {
        return sendJson(req, res, 404, { message: 'Seçilen departman şirketinizde bulunamadı.' });
      }
      snapshotUserIds = getActiveUserIdsForDepartments(orgId, [targetDepartmentId], true);
      if (snapshotUserIds.length === 0) {
        return sendJson(req, res, 400, { message: `'${targetDept.Name}' departmanında aktif kullanıcı bulunmuyor.` });
      }
      notifyLabel = `@${targetDept.Name} (${snapshotUserIds.length} kişi)`;
    } else if (targetMode === 'ROLE') {
      targetRoleDefinitionId = parseInt(body.targetRoleDefinitionId, 10);
      if (!targetRoleDefinitionId) {
        return sendJson(req, res, 400, { message: 'Hedef rol grubu (targetRoleDefinitionId) seçilmelidir.' });
      }
      const targetRole = db.prepare('SELECT Id, Name FROM RoleDefinitions WHERE Id = ? AND OrganizationId = ?').get(targetRoleDefinitionId, orgId);
      if (!targetRole) {
        return sendJson(req, res, 404, { message: 'Seçilen rol grubu şirketinizde bulunamadı.' });
      }
      snapshotUserIds = getActiveUserIdsForRoles(orgId, [targetRoleDefinitionId]);
      if (snapshotUserIds.length === 0) {
        return sendJson(req, res, 400, { message: `'${targetRole.Name}' rolüne sahip aktif kullanıcı bulunmuyor.` });
      }
      notifyLabel = `@${targetRole.Name} (${snapshotUserIds.length} kişi)`;
    } else if (targetMode === 'USER') {
      targetUserId = parseInt(body.targetUserId, 10);
      if (!targetUserId) {
        return sendJson(req, res, 400, { message: 'Hedef kişi (targetUserId) seçilmelidir.' });
      }
      const targetUser = db
        .prepare('SELECT Id, FullName, TeamId FROM Users WHERE Id = ? AND OrganizationId = ? AND IsActive = 1')
        .get(targetUserId, orgId);
      if (!targetUser) {
        return sendJson(req, res, 404, { message: 'Seçilen hedef kullanıcı şirketinizde bulunamadı veya pasif.' });
      }
      targetTeamId = targetUser.TeamId ? Number(targetUser.TeamId) : null;
      snapshotUserIds = [Number(targetUser.Id)];
      notifyLabel = targetUser.FullName;
    } else if (targetMode === 'TAG') {
      targetTagId = parseInt(body.targetTagId, 10);
      if (!targetTagId) {
        return sendJson(req, res, 400, { message: 'Hedef etiket / unvan grubu (targetTagId) seçilmelidir.' });
      }
      const targetTag = db
        .prepare('SELECT Id, Name FROM Tags WHERE Id = ? AND OrganizationId = ?')
        .get(targetTagId, orgId);
      if (!targetTag) {
        return sendJson(req, res, 404, { message: 'Seçilen etiket şirketinizde bulunamadı.' });
      }
      snapshotUserIds = getActiveUserIdsForTags(orgId, [targetTagId]);
      if (snapshotUserIds.length === 0) {
        return sendJson(req, res, 400, { message: `'${targetTag.Name}' etiketine sahip aktif kullanıcı bulunmuyor.` });
      }
      notifyLabel = `@${targetTag.Name} (${snapshotUserIds.length} kişi)`;
    }

    const itemDisplay = formatDisplayCode(item.Type, Number(item.SequenceNumber || item.Id));
    let depId;
    if (targetMode === 'TEAM') {
      depId = insertDependencyWithNotifications({
        orgId,
        sourceTeam,
        sourceWorkItemId: workItemId,
        sourceWorkItemDisplay: itemDisplay,
        sourceWorkItemTitle: item.Title,
        sourceSprintId: item.SprintId || null,
        targetTeamId,
        targetTeamName,
        description,
        actorUserId: currentUser.id,
        clientIp,
      });
      db.prepare('UPDATE WorkItemDependencies SET TargetMode = ?, BasePoints = ?, BonusPoints = ? WHERE Id = ? AND OrganizationId = ?')
        .run('TEAM', basePoints, 0, depId, orgId);
    } else {
      db.exec('BEGIN IMMEDIATE TRANSACTION;');
      try {
        const resIns = db.prepare(`
          INSERT INTO WorkItemDependencies
            (OrganizationId, SourceWorkItemId, SourceSprintId, SourceTeamId, TargetTeamId, TargetMode, TargetUserId, TargetTagId, TargetDepartmentId, TargetRoleDefinitionId, BasePoints, BonusPoints, Description, Status, CreatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', datetime('now'))
        `).run(orgId, workItemId, item.SprintId || null, sourceTeam.Id, targetTeamId, targetMode, targetUserId, targetTagId, targetDepartmentId, targetRoleDefinitionId, basePoints, bonusPoints, description);
        depId = Number(resIns.lastInsertRowid);

        const insRec = db.prepare(`
          INSERT OR IGNORE INTO DependencyRecipients (OrganizationId, DependencyId, UserId, TagId, DepartmentId, RoleDefinitionId, RecipientStatus, AwardedPoints, CreatedAt)
          VALUES (?, ?, ?, ?, ?, ?, 'OPEN', 0, datetime('now'))
        `);
        for (const uid of snapshotUserIds) {
          insRec.run(
            orgId,
            depId,
            uid,
            targetMode === 'TAG' ? targetTagId : null,
            targetMode === 'DEPARTMENT' ? targetDepartmentId : null,
            targetMode === 'ROLE' ? targetRoleDefinitionId : null
          );
        }
        db.exec('COMMIT;');
      } catch (depErr) {
        db.exec('ROLLBACK;');
        throw depErr;
      }

      recordActivity(workItemId, 'Created', 'ExternalDependency', null, `${notifyLabel} hedefine bağımlılık eklendi: ${description.slice(0, 120)}`);

      for (const uid of snapshotUserIds) {
        if (uid === currentUser.id) continue;
        createNotification({
          organizationId: orgId,
          userId: uid,
          type: 'DependencyCreated',
          title: isSharedPoolMode
            ? `Ortak İş Bağımlılığı (${notifyLabel}) +${basePoints + bonusPoints} Puan`
            : `Size Atanan Bağımlılık: ${sourceTeam.Name}`,
          message: `${sourceTeam.Name} ekibi ${itemDisplay} (${item.Title}) için destek bekliyor: ${description.slice(0, 160)}`,
          relatedWorkItemId: workItemId,
        });
      }

      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        teamId: sourceTeam.Id,
        action: 'DEPENDENCY_CREATED',
        targetType: 'WorkItemDependency',
        targetId: depId,
        details: `${itemDisplay} için ${notifyLabel} hedefine bağımlılık oluşturuldu (Baz: ${basePoints}, Bonus: ${bonusPoints}).`,
        ipAddress: clientIp,
      });
    }

    const created = getDependencyByIdWithJoins(depId, orgId);
    return sendJson(req, res, 201, {
      ...normalizeDependency(created, currentUser.id),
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

    const rawDepMode = String(dep.TargetMode || '').toUpperCase();
    const targetMode = ['TEAM', 'DEPARTMENT', 'USER', 'ROLE', 'TAG'].includes(rawDepMode) ? rawDepMode : 'TEAM';
    const isSharedPoolMode = targetMode === 'TAG' || targetMode === 'DEPARTMENT' || targetMode === 'ROLE';
    const isPatron = currentUser.isPatron || currentUser.role === 'Patron';
    let authorized = isPatron;

    if (!authorized && targetMode === 'TEAM') {
      const isTargetTeamMember =
        (currentUser.teamId !== null && Number(currentUser.teamId) === Number(dep.TargetTeamId)) ||
        (dep.TargetTeamId ? isUserInTeam(orgId, Number(dep.TargetTeamId), currentUser.id) : false);
      authorized = isTargetTeamMember && (currentUser.role === 'Leader' || Boolean(currentUser.permissions.canManageDependencies));
    } else if (!authorized && targetMode === 'USER') {
      authorized = Number(dep.TargetUserId) === Number(currentUser.id);
    } else if (!authorized && isSharedPoolMode) {
      const rec = db
        .prepare('SELECT Id FROM DependencyRecipients WHERE OrganizationId = ? AND DependencyId = ? AND UserId = ?')
        .get(orgId, depId, currentUser.id);
      authorized = Boolean(rec);
    }

    if (!authorized) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        teamId: currentUser.teamId,
        action: 'ACCESS_DENIED',
        targetType: 'WorkItemDependency',
        targetId: depId,
        details: `${currentUser.username}, yetkisiz bağımlılık durum güncelleme denemesi.`,
        ipAddress: clientIp,
      });
      return sendJson(req, res, 403, {
        message: DEPENDENCY_FORBIDDEN_UPDATE_MESSAGE,
      });
    }

    const body = await parseBody(req);
    const nextStatus = typeof body.status === 'string' ? body.status.trim() : '';
    if (!VALID_DEPENDENCY_STATUSES.has(nextStatus)) {
      return sendJson(req, res, 400, { message: 'Bağımlılık durumu yalnızca Pending, InProgress, Resolved veya Rejected olabilir.' });
    }

    const basePoints = dep.BasePoints !== undefined && dep.BasePoints !== null ? Number(dep.BasePoints) : 2;
    const bonusPoints = dep.BonusPoints !== undefined && dep.BonusPoints !== null ? Number(dep.BonusPoints) : 0;
    const totalPoints = basePoints + bonusPoints;
    let awardedNow = false;

    if (nextStatus === 'Resolved') {
      db.exec('BEGIN IMMEDIATE TRANSACTION;');
      try {
        // Atomic first-resolver-wins update
        const updRes = db.prepare(`
          UPDATE WorkItemDependencies
          SET Status = 'Resolved', ResolvedByUserId = ?, ResolvedAt = datetime('now')
          WHERE Id = ? AND OrganizationId = ? AND Status != 'Resolved'
        `).run(currentUser.id, depId, orgId);

        if (Number(updRes.changes) === 0) {
          db.exec('ROLLBACK;');
          const resolvedDep = getDependencyByIdWithJoins(depId, orgId);
          const resolverName = (resolvedDep && resolvedDep.ResolvedByName) || 'başka bir kullanıcı';
          return sendJson(req, res, 409, {
            code: 'ALREADY_RESOLVED',
            message: `Bu bağımlılık az önce ${resolverName} tarafından tamamlandı.`,
            dependency: normalizeDependency(resolvedDep, currentUser.id),
          });
        }

        if (isSharedPoolMode || targetMode === 'USER') {
          db.prepare(`
            UPDATE DependencyRecipients
            SET RecipientStatus = 'RESOLVED_BY_SELF', AwardedPoints = ?
            WHERE OrganizationId = ? AND DependencyId = ? AND UserId = ?
          `).run(totalPoints, orgId, depId, currentUser.id);
          db.prepare(`
            UPDATE DependencyRecipients
            SET RecipientStatus = 'RESOLVED_BY_OTHER', AwardedPoints = 0
            WHERE OrganizationId = ? AND DependencyId = ? AND UserId != ?
          `).run(orgId, depId, currentUser.id);

          let reason = 'Kişiye atanan bağımlılık çözümü';
          if (targetMode === 'DEPARTMENT' && dep.TargetDepartmentId) {
            const deptRow = db.prepare('SELECT Name FROM Departments WHERE Id = ? AND OrganizationId = ?').get(dep.TargetDepartmentId, orgId);
            reason = `Ortak bağımlılık çözümü (@${deptRow ? deptRow.Name : 'Departman'}) — İlk çözen bonusu`;
          } else if (targetMode === 'ROLE' && dep.TargetRoleDefinitionId) {
            const roleRow = db.prepare('SELECT Name FROM RoleDefinitions WHERE Id = ? AND OrganizationId = ?').get(dep.TargetRoleDefinitionId, orgId);
            reason = `Ortak bağımlılık çözümü (@${roleRow ? roleRow.Name : 'Rol'}) — İlk çözen bonusu`;
          } else if (targetMode === 'TAG') {
            const tagRow = dep.TargetTagId
              ? db.prepare('SELECT Name FROM Tags WHERE Id = ? AND OrganizationId = ?').get(dep.TargetTagId, orgId)
              : null;
            reason = `Ortak bağımlılık çözümü (@${tagRow ? tagRow.Name : 'Etiket'}) — İlk çözen bonusu`;
          }

          const awardRes = db.prepare(`
            INSERT OR IGNORE INTO PointAwards
              (OrganizationId, UserId, SourceType, SourceId, BasePoints, BonusPoints, TotalPoints, Reason, CreatedAt)
            VALUES (?, ?, 'DependencyResolved', ?, ?, ?, ?, ?, datetime('now'))
          `).run(orgId, currentUser.id, depId, basePoints, bonusPoints, totalPoints, reason);
          awardedNow = Number(awardRes.changes) > 0;
        }
        db.exec('COMMIT;');
      } catch (resErr) {
        db.exec('ROLLBACK;');
        throw resErr;
      }
    } else {
      if (isSharedPoolMode && dep.Status === 'Resolved' && !isPatron) {
        return sendJson(req, res, 409, {
          message: 'Tamamlanmış ortak bağımlılık yalnızca Patron tarafından yeniden açılabilir.',
        });
      }
      db.prepare(`
        UPDATE WorkItemDependencies
        SET Status = ?, ResolvedByUserId = NULL, ResolvedAt = NULL
        WHERE Id = ? AND OrganizationId = ?
      `).run(nextStatus, depId, orgId);
    }

    if (dep.SourceWorkItemId) {
      recordActivity(dep.SourceWorkItemId, 'Updated', 'ExternalDependency', dep.Status, nextStatus);
    }

    const sourceLeaders = db
      .prepare("SELECT Id FROM Users WHERE OrganizationId = ? AND TeamId = ? AND Role = 'Leader' AND IsActive = 1")
      .all(orgId, dep.SourceTeamId);
    const sourceItem = dep.SourceWorkItemId
      ? db.prepare('SELECT SequenceNumber, Type, Title, AssigneeUserId FROM WorkItems WHERE Id = ? AND OrganizationId = ?').get(dep.SourceWorkItemId, orgId)
      : null;
    const sourceSprint = dep.SourceSprintId
      ? db.prepare('SELECT Name FROM Sprints WHERE Id = ? AND OrganizationId = ?').get(dep.SourceSprintId, orgId)
      : null;
    const statusLabelMap = {
      Pending: 'Onay Bekliyor',
      InProgress: 'İşlemde',
      Resolved: 'Tamamlandı',
      Rejected: 'Reddedildi',
    };
    const contextLabel = sourceItem
      ? `${formatDisplayCode(sourceItem.Type, Number(sourceItem.SequenceNumber || dep.SourceWorkItemId))} (${sourceItem.Title})`
      : `${sourceSprint ? sourceSprint.Name : `Sprint #${dep.SourceSprintId}`}`;

    const recipients = new Set(sourceLeaders.map((l) => l.Id));
    if (sourceItem && sourceItem.AssigneeUserId) recipients.add(Number(sourceItem.AssigneeUserId));
    recipients.delete(currentUser.id);

    for (const recipientId of recipients) {
      createNotification({
        organizationId: orgId,
        userId: recipientId,
        type: nextStatus === 'Resolved' ? 'DependencyResolved' : 'DependencyUpdated',
        title: nextStatus === 'Resolved' ? 'Dış Bağımlılık Tamamlandı' : 'Dış Bağımlılık Güncellendi',
        message: `${contextLabel} için beklenen bağımlılık ${currentUser.fullName} tarafından '${statusLabelMap[nextStatus] || nextStatus}' olarak güncellendi.`,
        relatedWorkItemId: dep.SourceWorkItemId || null,
      });
    }

    if (nextStatus === 'Resolved' && (targetMode === 'TAG' || targetMode === 'USER')) {
      const otherRecipients = db
        .prepare('SELECT UserId FROM DependencyRecipients WHERE OrganizationId = ? AND DependencyId = ? AND UserId != ?')
        .all(orgId, depId, currentUser.id);
      for (const orow of otherRecipients) {
        createNotification({
          organizationId: orgId,
          userId: Number(orow.UserId),
          type: 'DependencyResolved',
          title: 'Ortak Bağımlılık Tamamlandı',
          message: `${contextLabel} için ortak bağımlılık ${currentUser.fullName} tarafından çözüldü.`,
          relatedWorkItemId: dep.SourceWorkItemId || null,
        });
      }
      const tagRow = dep.TargetTagId
        ? db.prepare('SELECT Name FROM Tags WHERE Id = ? AND OrganizationId = ?').get(dep.TargetTagId, orgId)
        : null;
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        targetUserId: currentUser.id,
        teamId: dep.SourceTeamId,
        action: 'DEPENDENCY_TAG_RESOLVED',
        targetType: 'WorkItemDependency',
        targetId: depId,
        details: `${currentUser.fullName} ortak bağımlılığı çözdü (${tagRow ? `@${tagRow.Name}` : 'Kişi'}). Kazanılan: +${totalPoints} Puan (Baz: ${basePoints}, Bonus: ${bonusPoints}).`,
        metadata: {
          targetUserName: currentUser.fullName,
          tagName: tagRow ? tagRow.Name : null,
          basePoints,
          bonusPoints,
          totalPoints,
          changes: [
            { field: 'dependencyStatus', label: 'Bağımlılık Durumu', oldValue: dep.Status, newValue: 'Resolved' },
            { field: 'bonusPoints', label: 'Kazanılan Puan', oldValue: '0', newValue: `+${totalPoints} (${basePoints}+${bonusPoints} bonus)` },
          ],
        },
        ipAddress: clientIp,
      });
    } else {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        actorRole: currentUser.role,
        teamId: dep.TargetTeamId || dep.SourceTeamId,
        action: 'DEPENDENCY_STATUS_UPDATED',
        targetType: 'WorkItemDependency',
        targetId: depId,
        details: `Bağımlılık #${depId}: ${dep.Status} -> ${nextStatus}.`,
        ipAddress: clientIp,
      });
    }

    const updated = getDependencyByIdWithJoins(depId, orgId);
    return sendJson(req, res, 200, {
      ...normalizeDependency(updated, currentUser.id),
      awardedPointsNow: awardedNow ? totalPoints : 0,
      sourceWorkItemUnresolvedCount: dep.SourceWorkItemId
        ? getUnresolvedDependencyCount(dep.SourceWorkItemId, orgId)
        : 0,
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

  // ----------------------------------------------------
  // ENCRYPTED THREADED MESSAGING ENDPOINTS (AES-256-GCM)
  // ----------------------------------------------------
  if (req.method === 'GET' && pathname === '/api/messages/unread-count') {
    return sendJson(req, res, 200, getUnreadMessageCounts(orgId, currentUser.id));
  }

  if (req.method === 'GET' && pathname === '/api/messages/autocomplete') {
    const type = String(searchParams.get('type') || 'user').toLowerCase();
    const rawQ = String(searchParams.get('q') || '').trim().toLowerCase();
    const safeLike = `%${rawQ}%`;

    if (type === 'workitem') {
      const wiRows = db
        .prepare(`
          SELECT w.Id, w.TeamId, w.SequenceNumber, w.Type, w.Title, w.Status, w.Priority, t.Name AS TeamName
          FROM WorkItems w
          LEFT JOIN Teams t ON t.Id = w.TeamId AND t.OrganizationId = w.OrganizationId
          WHERE w.OrganizationId = ?
            AND (
              ? = ''
              OR LOWER(w.Title) LIKE ?
              OR CAST(w.SequenceNumber AS TEXT) LIKE ?
              OR LOWER(w.Type) LIKE ?
              OR LOWER(t.Name) LIKE ?
            )
          ORDER BY w.Id DESC
          LIMIT 20
        `)
        .all(orgId, rawQ, safeLike, safeLike, safeLike, safeLike);

      return sendJson(
        req,
        res,
        200,
        wiRows.slice(0, 12).map((w) => ({
          id: w.Id,
          teamId: w.TeamId,
          teamName: w.TeamName || '',
          type: w.Type,
          sequenceNumber: w.SequenceNumber || w.Id,
          displayCode: formatDisplayCode(w.Type, w.SequenceNumber || w.Id),
          mentionToken: buildWorkItemMessageTag(w.Type, w.SequenceNumber || w.Id),
          title: w.Title,
          status: w.Status,
          priority: w.Priority || 'Medium',
        }))
      );
    }

    if (type === 'tag') {
      const tagRows = db.prepare(`
        SELECT t.Id, t.Name, t.NormalizedName, t.Color,
               COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN ut.UserId END) AS MemberCount
        FROM Tags t
        LEFT JOIN UserTags ut ON ut.TagId = t.Id AND ut.OrganizationId = t.OrganizationId
        LEFT JOIN Users u ON u.Id = ut.UserId AND u.OrganizationId = ut.OrganizationId
        WHERE t.OrganizationId = ?
          AND (? = '' OR LOWER(t.Name) LIKE ? OR LOWER(t.NormalizedName) LIKE ?)
        GROUP BY t.Id
        ORDER BY t.Name ASC
        LIMIT 12
      `).all(orgId, rawQ, safeLike, safeLike);
      return sendJson(req, res, 200, tagRows.map((t) => ({
        id: Number(t.Id),
        name: t.Name,
        normalizedName: t.NormalizedName,
        color: t.Color || '#0078D4',
        memberCount: Number(t.MemberCount || 0),
      })));
    }

    const tagsMap = getUserTagsMap(orgId);
    const userRows = db
      .prepare(`
        SELECT DISTINCT u.Id, u.Username, u.FullName, u.Role, t.Name AS TeamName
        FROM Users u
        LEFT JOIN Teams t ON t.Id = u.TeamId AND t.OrganizationId = u.OrganizationId
        LEFT JOIN UserTags ut ON ut.UserId = u.Id AND ut.OrganizationId = u.OrganizationId
        LEFT JOIN Tags tg ON tg.Id = ut.TagId AND tg.OrganizationId = ut.OrganizationId
        WHERE u.OrganizationId = ? AND u.IsActive = 1
          AND (
            ? = ''
            OR LOWER(u.Username) LIKE ?
            OR LOWER(u.FullName) LIKE ?
            OR LOWER(COALESCE(t.Name, '')) LIKE ?
            OR LOWER(COALESCE(tg.Name, '')) LIKE ?
          )
        ORDER BY u.FullName ASC
        LIMIT 12
      `)
      .all(orgId, rawQ, safeLike, safeLike, safeLike, safeLike);

    const mappedUsers = userRows.map((u) => ({
      id: u.Id,
      username: u.Username,
      fullName: u.FullName,
      role: u.Role,
      teamName: u.TeamName || null,
      tags: tagsMap.get(Number(u.Id)) || [],
    }));

    if (type === 'all') {
      const deptMap = getUserDepartmentsMap(orgId);
      const roleRows = db.prepare(`
        SELECT r.Id, r.Name, r.Code, r.HierarchyLevel, r.Color,
               COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN u.Id END) AS MemberCount
        FROM RoleDefinitions r
        LEFT JOIN Users u ON u.RoleDefinitionId = r.Id AND u.OrganizationId = r.OrganizationId
        WHERE r.OrganizationId = ?
          AND (? = '' OR LOWER(r.Name) LIKE ? OR LOWER(r.Code) LIKE ?)
        GROUP BY r.Id
        ORDER BY r.HierarchyLevel DESC, r.Name ASC
        LIMIT 12
      `).all(orgId, rawQ, safeLike, safeLike);

      const deptRows = db.prepare(`
        SELECT d.Id, d.Name, d.NormalizedName, d.Color, d.ParentDepartmentId,
               COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN ud.UserId END) AS MemberCount
        FROM Departments d
        LEFT JOIN UserDepartments ud ON ud.DepartmentId = d.Id AND ud.OrganizationId = d.OrganizationId
        LEFT JOIN Users u ON u.Id = ud.UserId AND u.OrganizationId = ud.OrganizationId
        WHERE d.OrganizationId = ? AND d.IsArchived = 0
          AND (? = '' OR LOWER(d.Name) LIKE ? OR LOWER(d.NormalizedName) LIKE ?)
        GROUP BY d.Id
        ORDER BY d.SortOrder ASC, d.Name ASC
        LIMIT 15
      `).all(orgId, rawQ, safeLike, safeLike);

      const tagRows = db.prepare(`
        SELECT t.Id, t.Name, t.NormalizedName, t.Color,
               COUNT(DISTINCT CASE WHEN u.IsActive = 1 THEN ut.UserId END) AS MemberCount
        FROM Tags t
        LEFT JOIN UserTags ut ON ut.TagId = t.Id AND ut.OrganizationId = t.OrganizationId
        LEFT JOIN Users u ON u.Id = ut.UserId AND u.OrganizationId = ut.OrganizationId
        WHERE t.OrganizationId = ?
          AND (? = '' OR LOWER(t.Name) LIKE ? OR LOWER(t.NormalizedName) LIKE ?)
        GROUP BY t.Id
        ORDER BY t.Name ASC
        LIMIT 10
      `).all(orgId, rawQ, safeLike, safeLike);

      const enrichedUsers = mappedUsers.map((u) => {
        const uDepts = deptMap.get(Number(u.id)) || [];
        return {
          ...u,
          departmentName: uDepts[0]?.name || null,
          departments: uDepts,
        };
      });

      return sendJson(req, res, 200, {
        users: enrichedUsers,
        departments: deptRows.map((d) => ({
          id: Number(d.Id),
          name: d.Name,
          normalizedName: d.NormalizedName,
          slug: String(d.NormalizedName || '').replace(/\s+/g, '-'),
          color: d.Color || '#0F766E',
          parentDepartmentId: d.ParentDepartmentId ? Number(d.ParentDepartmentId) : null,
          memberCount: Number(d.MemberCount || 0),
        })),
        roles: roleRows.map((r) => ({
          id: Number(r.Id),
          name: r.Name,
          code: r.Code,
          slug: String(r.Code || '').toLowerCase().replace(/_/g, '-'),
          hierarchyLevel: Number(r.HierarchyLevel || 25),
          color: r.Color || '#7C3AED',
          memberCount: Number(r.MemberCount || 0),
        })),
        tags: tagRows.map((t) => ({
          id: Number(t.Id),
          name: t.Name,
          normalizedName: t.NormalizedName,
          color: t.Color || '#0078D4',
          memberCount: Number(t.MemberCount || 0),
        })),
      });
    }

    return sendJson(req, res, 200, mappedUsers);
  }

  if (req.method === 'GET' && pathname === '/api/messages/threads') {
    const rawFolder = String(searchParams.get('folder') || 'inbox').toLowerCase();
    const folder = rawFolder === 'cc' ? 'cc' : rawFolder === 'sent' ? 'sent' : 'inbox';
    const search = String(searchParams.get('search') || '').trim().toLowerCase();
    const rawPageSize = parseInt(searchParams.get('pageSize') || '50', 10);
    const pageSize = Number.isInteger(rawPageSize) ? Math.min(Math.max(rawPageSize, 1), 50) : 50;

    let rows = [];
    if (folder === 'sent') {
      rows = db
        .prepare(`
          SELECT DISTINCT th.*
          FROM MessageThreads th
          LEFT JOIN Messages m ON m.ThreadId = th.Id AND m.OrganizationId = th.OrganizationId
          WHERE th.OrganizationId = ?
            AND (th.CreatedByUserId = ? OR m.SenderId = ?)
          ORDER BY th.LastMessageAt DESC, th.Id DESC
          LIMIT ?
        `)
        .all(orgId, currentUser.id, currentUser.id, pageSize);
    } else {
      const targetRole = folder === 'cc' ? 'Cc' : 'To';
      rows = db
        .prepare(`
          SELECT th.*, mp.IsRead AS MyIsRead
          FROM MessageThreads th
          INNER JOIN MessageParticipants mp
            ON mp.ThreadId = th.Id AND mp.OrganizationId = th.OrganizationId
          WHERE th.OrganizationId = ? AND mp.UserId = ? AND mp.Role = ?
          ORDER BY th.LastMessageAt DESC, th.Id DESC
          LIMIT ?
        `)
        .all(orgId, currentUser.id, targetRole, pageSize);
    }

    const threadIds = rows.map((r) => r.Id);
    const participantsByThread = new Map();
    const lastMessageByThread = new Map();
    const msgCountByThread = new Map();

    if (threadIds.length > 0) {
      const ph = threadIds.map(() => '?').join(',');
      const pRows = db
        .prepare(`
          SELECT mp.ThreadId, mp.UserId, mp.Role, mp.IsRead, mp.LastReadAt, u.Username, u.FullName, t.Name AS TeamName
          FROM MessageParticipants mp
          INNER JOIN Users u ON u.Id = mp.UserId AND u.OrganizationId = mp.OrganizationId
          LEFT JOIN Teams t ON t.Id = u.TeamId AND t.OrganizationId = u.OrganizationId
          WHERE mp.OrganizationId = ? AND mp.ThreadId IN (${ph})
        `)
        .all(orgId, ...threadIds);
      for (const p of pRows) {
        if (!participantsByThread.has(p.ThreadId)) participantsByThread.set(p.ThreadId, []);
        participantsByThread.get(p.ThreadId).push(p);
      }

      const lastRows = db
        .prepare(`
          SELECT m.ThreadId, m.SenderId, m.CreatedAt, u.FullName AS SenderName, u.Username AS SenderUsername,
                 COUNT(*) OVER (PARTITION BY m.ThreadId) AS MessageCount
          FROM Messages m
          INNER JOIN Users u ON u.Id = m.SenderId AND u.OrganizationId = m.OrganizationId
          WHERE m.OrganizationId = ? AND m.ThreadId IN (${ph})
          ORDER BY m.CreatedAt DESC, m.Id DESC
        `)
        .all(orgId, ...threadIds);
      for (const lm of lastRows) {
        if (!lastMessageByThread.has(lm.ThreadId)) {
          lastMessageByThread.set(lm.ThreadId, lm);
          msgCountByThread.set(lm.ThreadId, Number(lm.MessageCount || 1));
        }
      }
    }

    let items = rows.map((th) => {
      const subject = safeDecryptThreadSubject(th, orgId, currentUser.id, req);
      const parts = participantsByThread.get(th.Id) || [];
      const lm = lastMessageByThread.get(th.Id);
      const myPart = parts.find((p) => Number(p.UserId) === Number(currentUser.id));
      const isRead = folder === 'sent' ? (myPart ? Boolean(myPart.IsRead) : true) : Boolean(th.MyIsRead);
      return {
        id: th.Id,
        subject,
        keyVersion: th.KeyVersion,
        isEncrypted: true,
        createdByUserId: th.CreatedByUserId,
        createdAt: th.CreatedAt,
        lastMessageAt: th.LastMessageAt,
        lastSenderName: lm ? lm.SenderName : '',
        lastSenderUsername: lm ? lm.SenderUsername : '',
        messageCount: msgCountByThread.get(th.Id) || 0,
        isRead,
        participantCount: parts.length,
        toCount: parts.filter((p) => p.Role === 'To').length,
        ccCount: parts.filter((p) => p.Role === 'Cc').length,
      };
    });

    if (search) {
      items = items.filter(
        (it) =>
          (it.subject || '').toLowerCase().includes(search) ||
          (it.lastSenderName || '').toLowerCase().includes(search) ||
          (it.lastSenderUsername || '').toLowerCase().includes(search)
      );
    }

    return sendJson(req, res, 200, {
      folder,
      items,
      unreadCount: getUnreadMessageCounts(orgId, currentUser.id),
    });
  }

  const msgThreadMatch = pathname.match(/^\/api\/messages\/threads\/(\d+)$/);
  if (req.method === 'GET' && msgThreadMatch) {
    const threadId = parseInt(msgThreadMatch[1], 10);
    const threadRow = db
      .prepare('SELECT * FROM MessageThreads WHERE Id = ? AND OrganizationId = ?')
      .get(threadId, orgId);
    if (!threadRow) {
      return sendJson(req, res, 404, { message: 'Mesaj konusu bulunamadı.' });
    }
    if (!canAccessMessageThread(threadRow, orgId, currentUser.id)) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        action: 'MESSAGE_UNAUTHORIZED_ACCESS',
        targetType: 'MessageThread',
        targetId: threadId,
        details: 'Yetkisiz konu görüntüleme denemesi engellendi.',
        ipAddress: getClientIp(req),
      });
      return sendJson(req, res, 403, { message: 'Bu mesaj konusunu görüntüleme yetkiniz bulunmamaktadır.' });
    }

    const subject = safeDecryptThreadSubject(threadRow, orgId, currentUser.id, req);

    const pRows = db
      .prepare(`
        SELECT mp.UserId, mp.Role, mp.IsRead, mp.LastReadAt, u.Username, u.FullName, t.Name AS TeamName
        FROM MessageParticipants mp
        INNER JOIN Users u ON u.Id = mp.UserId AND u.OrganizationId = mp.OrganizationId
        LEFT JOIN Teams t ON t.Id = u.TeamId AND t.OrganizationId = u.OrganizationId
        WHERE mp.OrganizationId = ? AND mp.ThreadId = ?
        ORDER BY CASE mp.Role WHEN 'To' THEN 0 ELSE 1 END, u.FullName ASC
      `)
      .all(orgId, threadId);

    const mRows = db
      .prepare(`
        SELECT m.*, u.FullName AS SenderName, u.Username AS SenderUsername, u.Role AS SenderRole
        FROM Messages m
        INNER JOIN Users u ON u.Id = m.SenderId AND u.OrganizationId = m.OrganizationId
        WHERE m.OrganizationId = ? AND m.ThreadId = ?
        ORDER BY m.CreatedAt ASC, m.Id ASC
      `)
      .all(orgId, threadId);

    const msgIds = mRows.map((m) => m.Id);
    const mentionsByMsg = new Map();
    const linkedWorkItemMap = new Map();

    if (msgIds.length > 0) {
      const ph = msgIds.map(() => '?').join(',');
      const mentionRows = db
        .prepare(`
          SELECT mm.MessageId, mm.MentionedUserId, mm.MentionedTagId, mm.LinkedWorkItemId,
                 u.Username AS MentionedUsername, u.FullName AS MentionedFullName,
                 tg.Name AS MentionedTagName, tg.Color AS MentionedTagColor,
                 w.Id AS WiId, w.TeamId AS WiTeamId, w.Type AS WiType, w.SequenceNumber AS WiSeq,
                 w.Title AS WiTitle, w.Status AS WiStatus, w.Priority AS WiPriority
          FROM MessageMentions mm
          LEFT JOIN Users u ON u.Id = mm.MentionedUserId AND u.OrganizationId = mm.OrganizationId
          LEFT JOIN Tags tg ON tg.Id = mm.MentionedTagId AND tg.OrganizationId = mm.OrganizationId
          LEFT JOIN WorkItems w ON w.Id = mm.LinkedWorkItemId AND w.OrganizationId = mm.OrganizationId
          WHERE mm.OrganizationId = ? AND mm.MessageId IN (${ph})
        `)
        .all(orgId, ...msgIds);

      for (const mr of mentionRows) {
        if (!mentionsByMsg.has(mr.MessageId)) {
          mentionsByMsg.set(mr.MessageId, { users: [], tags: [], workItems: [] });
        }
        const bucket = mentionsByMsg.get(mr.MessageId);
        if (mr.MentionedUserId && mr.MentionedUsername) {
          bucket.users.push({
            id: mr.MentionedUserId,
            username: mr.MentionedUsername,
            fullName: mr.MentionedFullName || mr.MentionedUsername,
            tags: getUserTags(orgId, mr.MentionedUserId),
          });
        }
        if (mr.MentionedTagId && mr.MentionedTagName) {
          bucket.tags.push({
            id: mr.MentionedTagId,
            name: mr.MentionedTagName,
            color: mr.MentionedTagColor || '#0078D4',
          });
        }
        if (mr.LinkedWorkItemId !== null && mr.LinkedWorkItemId !== undefined) {
          const isDeleted = !mr.WiId;
          const wiDto = isDeleted
            ? {
                id: mr.LinkedWorkItemId,
                isDeleted: true,
                displayCode: 'Silinmiş Öğe',
                mentionToken: '',
                title: 'Silinmiş İş Öğesi',
                status: 'Closed',
                type: 'Task',
              }
            : {
                id: mr.WiId,
                teamId: mr.WiTeamId,
                isDeleted: false,
                type: mr.WiType,
                sequenceNumber: mr.WiSeq || mr.WiId,
                displayCode: formatDisplayCode(mr.WiType, mr.WiSeq || mr.WiId),
                mentionToken: buildWorkItemMessageTag(mr.WiType, mr.WiSeq || mr.WiId),
                title: mr.WiTitle,
                status: mr.WiStatus,
                priority: mr.WiPriority || 'Medium',
              };
          bucket.workItems.push(wiDto);
          if (!linkedWorkItemMap.has(String(wiDto.id))) {
            linkedWorkItemMap.set(String(wiDto.id), wiDto);
          }
        }
      }
    }

    const messages = mRows.map((m) => {
      const dec = safeDecryptMessageBody(m, orgId, currentUser.id, req);
      const body = typeof dec === 'string' ? dec : dec.text;
      const decryptFailed = typeof dec === 'object' && Boolean(dec.decryptFailed);
      const bucket = mentionsByMsg.get(m.Id) || { users: [], tags: [], workItems: [] };
      return {
        id: m.Id,
        threadId: m.ThreadId,
        senderId: m.SenderId,
        senderName: m.SenderName,
        senderUsername: m.SenderUsername,
        senderRole: m.SenderRole,
        body,
        keyVersion: m.KeyVersion,
        isEncrypted: true,
        decryptFailed,
        createdAt: m.CreatedAt,
        mentionedUsers: bucket.users,
        mentionedTags: bucket.tags,
        linkedWorkItems: bucket.workItems,
      };
    });

    const creatorRow = db
      .prepare('SELECT Id, Username, FullName FROM Users WHERE Id = ? AND OrganizationId = ?')
      .get(threadRow.CreatedByUserId, orgId);

    return sendJson(req, res, 200, {
      id: threadRow.Id,
      subject,
      keyVersion: threadRow.KeyVersion,
      isEncrypted: true,
      createdByUserId: threadRow.CreatedByUserId,
      createdByName: creatorRow ? creatorRow.FullName : '',
      createdByUsername: creatorRow ? creatorRow.Username : '',
      createdAt: threadRow.CreatedAt,
      lastMessageAt: threadRow.LastMessageAt,
      toParticipants: pRows.filter((p) => p.Role === 'To').map(mapParticipantUserDto),
      ccParticipants: pRows.filter((p) => p.Role === 'Cc').map(mapParticipantUserDto),
      linkedWorkItems: Array.from(linkedWorkItemMap.values()),
      messages,
      unreadCount: getUnreadMessageCounts(orgId, currentUser.id),
    });
  }

  if (req.method === 'POST' && pathname === '/api/messages/threads') {
    const rate = checkMessageRateLimit(currentUser.id);
    if (!rate.allowed) {
      return sendJson(
        req,
        res,
        429,
        { message: 'Çok sık mesaj gönderiyorsunuz. Lütfen kısa süre sonra tekrar deneyiniz.' },
        { 'Retry-After': String(rate.retryAfterSeconds) }
      );
    }

    const payload = await parseBody(req);
    const subject = typeof payload.subject === 'string' ? payload.subject.trim() : '';
    const body = typeof payload.body === 'string' ? payload.body.trim() : '';
    if (!subject) {
      return sendJson(req, res, 400, { message: 'Konu başlığı zorunludur.' });
    }
    if (subject.length > MESSAGE_SUBJECT_MAX_LEN) {
      return sendJson(req, res, 400, { message: `Konu başlığı en fazla ${MESSAGE_SUBJECT_MAX_LEN} karakter olabilir.` });
    }
    if (!body) {
      return sendJson(req, res, 400, { message: 'Mesaj içeriği boş olamaz.' });
    }
    if (body.length > MESSAGE_BODY_MAX_LEN) {
      return sendJson(req, res, 400, { message: `Mesaj içeriği en fazla ${MESSAGE_BODY_MAX_LEN} karakter olabilir.` });
    }

    const rawToIds = Array.isArray(payload.toUserIds) ? payload.toUserIds : [];
    const rawCcIds = Array.isArray(payload.ccUserIds) ? payload.ccUserIds : [];
    const rawMentionIds = Array.isArray(payload.mentionedUserIds) ? payload.mentionedUserIds : [];
    const rawMentionTagIds = Array.isArray(payload.mentionedTagIds) ? payload.mentionedTagIds : [];
    const rawMentionDeptIds = Array.isArray(payload.mentionedDepartmentIds) ? payload.mentionedDepartmentIds : [];
    const rawMentionRoleIds = Array.isArray(payload.mentionedRoleDefinitionIds) ? payload.mentionedRoleDefinitionIds : [];
    const rawWorkItemIds = Array.isArray(payload.linkedWorkItemIds) ? payload.linkedWorkItemIds : [];

    let toIds = Array.from(new Set(rawToIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0)));
    const ccIds = Array.from(
      new Set(rawCcIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0 && !toIds.includes(n)))
    );

    const { matchedUserIds, matchedTagIds, matchedDepartmentIds, matchedRoleDefinitionIds, matchedWorkItemIds } = extractMessageReferences(body, orgId);
    const allMentionTagIds = Array.from(
      new Set([
        ...rawMentionTagIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedTagIds || []),
      ])
    );
    const allMentionDeptIds = Array.from(
      new Set([
        ...rawMentionDeptIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedDepartmentIds || []),
      ])
    );
    const allMentionRoleIds = Array.from(
      new Set([
        ...rawMentionRoleIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedRoleDefinitionIds || []),
      ])
    );

    if (allMentionTagIds.length > 0) {
      const phT = allMentionTagIds.map(() => '?').join(',');
      const validTags = db.prepare(`SELECT Id FROM Tags WHERE OrganizationId = ? AND Id IN (${phT})`).all(orgId, ...allMentionTagIds);
      if (validTags.length !== allMentionTagIds.length) {
        return sendJson(req, res, 403, { message: 'Etiketlenen unvan gruplarından biri bu organizasyonda bulunamadı.' });
      }
    }

    const expandedTagUserIds = getActiveUserIdsForTags(orgId, allMentionTagIds);
    const expandedDeptUserIds = getActiveUserIdsForDepartments(orgId, allMentionDeptIds, true);
    const expandedRoleUserIds = getActiveUserIdsForRoles(orgId, allMentionRoleIds);
    const allExpandedGroupUserIds = Array.from(new Set([...expandedTagUserIds, ...expandedDeptUserIds, ...expandedRoleUserIds]));

    if (toIds.length === 0 && allExpandedGroupUserIds.length > 0) {
      toIds = allExpandedGroupUserIds.filter((uid) => uid !== currentUser.id);
      if (toIds.length === 0) toIds = allExpandedGroupUserIds;
    }

    if (toIds.length === 0) {
      return sendJson(req, res, 400, { message: 'En az bir alıcı (Kime / To) veya geçerli bir departman / rol / etiket grubu seçmelisiniz.' });
    }

    const allMentionIds = Array.from(
      new Set([
        ...rawMentionIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedUserIds),
        ...allExpandedGroupUserIds,
      ])
    );
    const allWorkItemIds = Array.from(
      new Set([
        ...rawWorkItemIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedWorkItemIds),
      ])
    );

    // Tenant isolation verification for ALL referenced users & work items
    const checkUserIds = Array.from(new Set([...toIds, ...ccIds, ...allMentionIds]));
    if (checkUserIds.length > 0) {
      const ph = checkUserIds.map(() => '?').join(',');
      const validUsers = db
        .prepare(`SELECT Id FROM Users WHERE OrganizationId = ? AND IsActive = 1 AND Id IN (${ph})`)
        .all(orgId, ...checkUserIds);
      const validUserSet = new Set(validUsers.map((u) => Number(u.Id)));
      for (const uid of [...toIds, ...ccIds]) {
        if (!validUserSet.has(uid)) {
          return sendJson(req, res, 403, { message: 'Seçilen alıcılardan biri bu organizasyonda bulunamadı veya aktif değil.' });
        }
      }
      for (const mid of allMentionIds) {
        if (!validUserSet.has(mid)) {
          return sendJson(req, res, 403, { message: 'Etiketlenen kullanıcılardan biri bu organizasyonda bulunamadı.' });
        }
      }
    }

    let validWorkItemSet = new Set();
    if (allWorkItemIds.length > 0) {
      const ph = allWorkItemIds.map(() => '?').join(',');
      const validWis = db
        .prepare(`SELECT Id FROM WorkItems WHERE OrganizationId = ? AND Id IN (${ph})`)
        .all(orgId, ...allWorkItemIds);
      validWorkItemSet = new Set(validWis.map((w) => Number(w.Id)));
      if (validWorkItemSet.size !== allWorkItemIds.length) {
        return sendJson(req, res, 403, { message: 'Bağlanan iş öğelerinden biri bu organizasyonda bulunamadı.' });
      }
    }

    const encSubject = encryptMessageText(subject, orgId);
    const encBody = encryptMessageText(body, orgId);

    let createdThreadId = 0;
    let createdMessageId = 0;

    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const thRes = db
        .prepare(`
          INSERT INTO MessageThreads (OrganizationId, SubjectCiphertext, SubjectNonce, SubjectTag, KeyVersion, CreatedByUserId, CreatedAt, LastMessageAt)
          VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        `)
        .run(orgId, encSubject.ciphertext, encSubject.nonce, encSubject.tag, encSubject.keyVersion, currentUser.id);
      createdThreadId = Number(thRes.lastInsertRowid);

      const insPart = db.prepare(`
        INSERT OR IGNORE INTO MessageParticipants (OrganizationId, ThreadId, UserId, Role, IsRead, LastReadAt)
        VALUES (?, ?, ?, ?, ?, ?)
      `);

      for (const uid of toIds) {
        const isSelf = uid === currentUser.id;
        insPart.run(orgId, createdThreadId, uid, 'To', isSelf ? 1 : 0, isSelf ? new Date().toISOString() : null);
      }

      const finalCcSet = new Set(ccIds);
      for (const mid of allMentionIds) {
        if (!toIds.includes(mid) && mid !== currentUser.id) {
          finalCcSet.add(mid);
        }
      }
      for (const uid of finalCcSet) {
        const isSelf = uid === currentUser.id;
        insPart.run(orgId, createdThreadId, uid, 'Cc', isSelf ? 1 : 0, isSelf ? new Date().toISOString() : null);
      }

      const msgRes = db
        .prepare(`
          INSERT INTO Messages (OrganizationId, ThreadId, SenderId, BodyCiphertext, BodyNonce, BodyTag, KeyVersion, CreatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `)
        .run(orgId, createdThreadId, currentUser.id, encBody.ciphertext, encBody.nonce, encBody.tag, encBody.keyVersion);
      createdMessageId = Number(msgRes.lastInsertRowid);

      const insMention = db.prepare(`
        INSERT INTO MessageMentions (OrganizationId, MessageId, MentionedUserId, MentionedTagId, MentionedDepartmentId, MentionedRoleDefinitionId, LinkedWorkItemId)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const mid of allMentionIds) {
        insMention.run(orgId, createdMessageId, mid, null, null, null, null);
      }
      for (const tid of allMentionTagIds) {
        insMention.run(orgId, createdMessageId, null, tid, null, null, null);
      }
      for (const did of allMentionDeptIds) {
        insMention.run(orgId, createdMessageId, null, null, did, null, null);
      }
      for (const rid of allMentionRoleIds) {
        insMention.run(orgId, createdMessageId, null, null, null, rid, null);
      }
      for (const wid of validWorkItemSet) {
        insMention.run(orgId, createdMessageId, null, null, null, null, wid);
      }

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

    // Mention notifications (NO message body/subject leaked!)
    const senderLabel = currentUser.fullName || currentUser.username || 'Bir ekip üyesi';
    for (const mid of allMentionIds) {
      if (mid !== currentUser.id) {
        createNotification({
          organizationId: orgId,
          userId: mid,
          type: 'MessageMention',
          title: 'Bir konuda etiketlendiniz',
          message: `${senderLabel} sizi bir mesaj konusunda etiketledi.`,
          windowKey: `msg-mention:${createdMessageId}:${mid}`,
        });
      }
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      action: 'MESSAGE_THREAD_CREATED',
      targetType: 'MessageThread',
      targetId: createdThreadId,
      details: `To=${toIds.length}, Cc=${ccIds.length}, Mentions=${allMentionIds.length}, LinkedWorkItems=${validWorkItemSet.size}`,
      ipAddress: getClientIp(req),
    });

    return sendJson(req, res, 201, {
      id: createdThreadId,
      messageId: createdMessageId,
      unreadCount: getUnreadMessageCounts(orgId, currentUser.id),
    });
  }

  const msgReplyMatch = pathname.match(/^\/api\/messages\/threads\/(\d+)\/reply$/);
  if (req.method === 'POST' && msgReplyMatch) {
    const threadId = parseInt(msgReplyMatch[1], 10);
    const rate = checkMessageRateLimit(currentUser.id);
    if (!rate.allowed) {
      return sendJson(
        req,
        res,
        429,
        { message: 'Çok sık mesaj gönderiyorsunuz. Lütfen kısa süre sonra tekrar deneyiniz.' },
        { 'Retry-After': String(rate.retryAfterSeconds) }
      );
    }

    const threadRow = db
      .prepare('SELECT * FROM MessageThreads WHERE Id = ? AND OrganizationId = ?')
      .get(threadId, orgId);
    if (!threadRow) {
      return sendJson(req, res, 404, { message: 'Mesaj konusu bulunamadı.' });
    }
    if (!canAccessMessageThread(threadRow, orgId, currentUser.id)) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        action: 'MESSAGE_UNAUTHORIZED_ACCESS',
        targetType: 'MessageThread',
        targetId: threadId,
        details: 'Yetkisiz yanıtlama denemesi engellendi.',
        ipAddress: getClientIp(req),
      });
      return sendJson(req, res, 403, { message: 'Bu mesaj konusuna yanıt verme yetkiniz bulunmamaktadır.' });
    }

    const payload = await parseBody(req);
    const body = typeof payload.body === 'string' ? payload.body.trim() : '';
    if (!body) {
      return sendJson(req, res, 400, { message: 'Yanıt içeriği boş olamaz.' });
    }
    if (body.length > MESSAGE_BODY_MAX_LEN) {
      return sendJson(req, res, 400, { message: `Mesaj içeriği en fazla ${MESSAGE_BODY_MAX_LEN} karakter olabilir.` });
    }

    const rawMentionIds = Array.isArray(payload.mentionedUserIds) ? payload.mentionedUserIds : [];
    const rawMentionTagIds = Array.isArray(payload.mentionedTagIds) ? payload.mentionedTagIds : [];
    const rawMentionDeptIds = Array.isArray(payload.mentionedDepartmentIds) ? payload.mentionedDepartmentIds : [];
    const rawMentionRoleIds = Array.isArray(payload.mentionedRoleDefinitionIds) ? payload.mentionedRoleDefinitionIds : [];
    const rawWorkItemIds = Array.isArray(payload.linkedWorkItemIds) ? payload.linkedWorkItemIds : [];
    const { matchedUserIds, matchedTagIds, matchedDepartmentIds, matchedRoleDefinitionIds, matchedWorkItemIds } = extractMessageReferences(body, orgId);

    const allMentionTagIds = Array.from(
      new Set([
        ...rawMentionTagIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedTagIds || []),
      ])
    );
    const allMentionDeptIds = Array.from(
      new Set([
        ...rawMentionDeptIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedDepartmentIds || []),
      ])
    );
    const allMentionRoleIds = Array.from(
      new Set([
        ...rawMentionRoleIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedRoleDefinitionIds || []),
      ])
    );
    if (allMentionTagIds.length > 0) {
      const phT = allMentionTagIds.map(() => '?').join(',');
      const validTags = db.prepare(`SELECT Id FROM Tags WHERE OrganizationId = ? AND Id IN (${phT})`).all(orgId, ...allMentionTagIds);
      if (validTags.length !== allMentionTagIds.length) {
        return sendJson(req, res, 403, { message: 'Etiketlenen unvan gruplarından biri bu organizasyonda bulunamadı.' });
      }
    }
    const expandedTagUserIds = getActiveUserIdsForTags(orgId, allMentionTagIds);
    const expandedDeptUserIds = getActiveUserIdsForDepartments(orgId, allMentionDeptIds, true);
    const expandedRoleUserIds = getActiveUserIdsForRoles(orgId, allMentionRoleIds);

    const allMentionIds = Array.from(
      new Set([
        ...rawMentionIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedUserIds),
        ...expandedTagUserIds,
        ...expandedDeptUserIds,
        ...expandedRoleUserIds,
      ])
    );
    const allWorkItemIds = Array.from(
      new Set([
        ...rawWorkItemIds.map((v) => parseInt(v, 10)).filter((n) => Number.isInteger(n) && n > 0),
        ...Array.from(matchedWorkItemIds),
      ])
    );

    if (allMentionIds.length > 0) {
      const ph = allMentionIds.map(() => '?').join(',');
      const validUsers = db
        .prepare(`SELECT Id FROM Users WHERE OrganizationId = ? AND IsActive = 1 AND Id IN (${ph})`)
        .all(orgId, ...allMentionIds);
      if (validUsers.length !== allMentionIds.length) {
        return sendJson(req, res, 403, { message: 'Etiketlenen kullanıcılardan biri bu organizasyonda bulunamadı.' });
      }
    }

    if (allWorkItemIds.length > 0) {
      const ph = allWorkItemIds.map(() => '?').join(',');
      const validWis = db
        .prepare(`SELECT Id FROM WorkItems WHERE OrganizationId = ? AND Id IN (${ph})`)
        .all(orgId, ...allWorkItemIds);
      if (validWis.length !== allWorkItemIds.length) {
        return sendJson(req, res, 403, { message: 'Bağlanan iş öğelerinden biri bu organizasyonda bulunamadı.' });
      }
    }

    const encBody = encryptMessageText(body, orgId);
    let replyMessageId = 0;

    db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      const msgRes = db
        .prepare(`
          INSERT INTO Messages (OrganizationId, ThreadId, SenderId, BodyCiphertext, BodyNonce, BodyTag, KeyVersion, CreatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `)
        .run(orgId, threadId, currentUser.id, encBody.ciphertext, encBody.nonce, encBody.tag, encBody.keyVersion);
      replyMessageId = Number(msgRes.lastInsertRowid);

      db.prepare("UPDATE MessageThreads SET LastMessageAt = datetime('now') WHERE Id = ? AND OrganizationId = ?").run(
        threadId,
        orgId
      );

      // Mark other participants as unread; auto-add newly mentioned users as CC
      db.prepare('UPDATE MessageParticipants SET IsRead = 0 WHERE OrganizationId = ? AND ThreadId = ? AND UserId != ?').run(
        orgId,
        threadId,
        currentUser.id
      );

      const insPart = db.prepare(`
        INSERT OR IGNORE INTO MessageParticipants (OrganizationId, ThreadId, UserId, Role, IsRead, LastReadAt)
        VALUES (?, ?, ?, 'Cc', 0, NULL)
      `);
      for (const mid of allMentionIds) {
        if (mid !== currentUser.id && mid !== Number(threadRow.CreatedByUserId)) {
          insPart.run(orgId, threadId, mid);
        }
      }

      // Ensure sender is marked read if they are a participant
      db.prepare("UPDATE MessageParticipants SET IsRead = 1, LastReadAt = datetime('now') WHERE OrganizationId = ? AND ThreadId = ? AND UserId = ?").run(
        orgId,
        threadId,
        currentUser.id
      );

      const insMention = db.prepare(`
        INSERT INTO MessageMentions (OrganizationId, MessageId, MentionedUserId, MentionedTagId, MentionedDepartmentId, MentionedRoleDefinitionId, LinkedWorkItemId)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const mid of allMentionIds) {
        insMention.run(orgId, replyMessageId, mid, null, null, null, null);
      }
      for (const tid of allMentionTagIds) {
        insMention.run(orgId, replyMessageId, null, tid, null, null, null);
      }
      for (const did of allMentionDeptIds) {
        insMention.run(orgId, replyMessageId, null, null, did, null, null);
      }
      for (const rid of allMentionRoleIds) {
        insMention.run(orgId, replyMessageId, null, null, null, rid, null);
      }
      for (const wid of allWorkItemIds) {
        insMention.run(orgId, replyMessageId, null, null, null, null, wid);
      }

      db.exec('COMMIT;');
    } catch (txErr) {
      db.exec('ROLLBACK;');
      throw txErr;
    }

    const senderLabel = currentUser.fullName || currentUser.username || 'Bir ekip üyesi';
    for (const mid of allMentionIds) {
      if (mid !== currentUser.id) {
        createNotification({
          organizationId: orgId,
          userId: mid,
          type: 'MessageMention',
          title: 'Bir konuda etiketlendiniz',
          message: `${senderLabel} sizi bir mesaj konusunda etiketledi.`,
          windowKey: `msg-mention:${replyMessageId}:${mid}`,
        });
      }
    }

    writeAuditLog({
      organizationId: orgId,
      userId: currentUser.id,
      action: 'MESSAGE_REPLY_SENT',
      targetType: 'MessageThread',
      targetId: threadId,
      details: `MessageId=${replyMessageId}, Mentions=${allMentionIds.length}, LinkedWorkItems=${allWorkItemIds.length}`,
      ipAddress: getClientIp(req),
    });

    return sendJson(req, res, 201, {
      id: replyMessageId,
      threadId,
      unreadCount: getUnreadMessageCounts(orgId, currentUser.id),
    });
  }

  const msgReadMatch = pathname.match(/^\/api\/messages\/threads\/(\d+)\/read$/);
  if (req.method === 'PATCH' && msgReadMatch) {
    const threadId = parseInt(msgReadMatch[1], 10);
    const threadRow = db
      .prepare('SELECT * FROM MessageThreads WHERE Id = ? AND OrganizationId = ?')
      .get(threadId, orgId);
    if (!threadRow) {
      return sendJson(req, res, 404, { message: 'Mesaj konusu bulunamadı.' });
    }
    if (!canAccessMessageThread(threadRow, orgId, currentUser.id)) {
      writeAuditLog({
        organizationId: orgId,
        userId: currentUser.id,
        action: 'MESSAGE_UNAUTHORIZED_ACCESS',
        targetType: 'MessageThread',
        targetId: threadId,
        details: 'Yetkisiz okundu işaretleme denemesi engellendi.',
        ipAddress: getClientIp(req),
      });
      return sendJson(req, res, 403, { message: 'Bu işlem için yetkiniz bulunmamaktadır.' });
    }

    db.prepare(`
      UPDATE MessageParticipants
      SET IsRead = 1, LastReadAt = datetime('now')
      WHERE OrganizationId = ? AND ThreadId = ? AND UserId = ?
    `).run(orgId, threadId, currentUser.id);

    return sendJson(req, res, 200, {
      ok: true,
      threadId,
      unreadCount: getUnreadMessageCounts(orgId, currentUser.id),
    });
  }

  return sendJson(req, res, 404, { message: 'Endpoint bulunamadı' });
}

const server = http.createServer(async (req, res) => {
  const traceId = crypto.randomUUID();
  req._traceId = traceId;
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname === '/health/live' && req.method === 'GET') {
      return sendJson(req, res, 200, { status: 'live', timestamp: new Date().toISOString() });
    }

    if (pathname === '/health/ready' && req.method === 'GET') {
      try {
        db.prepare('SELECT 1 AS ok').get();
        return sendJson(req, res, 200, {
          status: 'ready',
          database: 'connected',
          encryptionConfigured: !MESSAGE_ENCRYPTION.isEphemeral || !IS_PRODUCTION,
          timestamp: new Date().toISOString(),
        });
      } catch {
        return sendJson(req, res, 503, {
          status: 'unready',
          database: 'disconnected',
          timestamp: new Date().toISOString(),
        });
      }
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, pathname, url.searchParams);
      return;
    }

    handleStaticRequest(req, res, pathname);
  } catch (err) {
    const statusCode = err && err.statusCode ? err.statusCode : 500;
    logEvent('error', 'İşlenmeyen sunucu hatası', { traceId, statusCode });
    if (!res.headersSent) {
      sendProblem(
        req,
        res,
        statusCode,
        statusCode >= 500
          ? 'Sunucu tarafında beklenmeyen bir hata oluştu. Lütfen daha sonra tekrar deneyiniz.'
          : err.message,
        { traceId }
      );
    }
  }
});

server.listen(PORT, HOST, () => {
  logEvent('info', 'ASHURE server started', { host: HOST, port: PORT, env: process.env.NODE_ENV || 'development' });
});
