const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'sada.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#10b981',
    password_hash TEXT NOT NULL,
    personal_room_id TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    owner_id TEXT,
    title TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'عام',
    is_personal INTEGER NOT NULL DEFAULT 0,
    is_private INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT,
    max_members INTEGER NOT NULL DEFAULT 16,
    mic_mode TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    following_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower_id, following_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    user_id TEXT,
    sender_name TEXT NOT NULL,
    sender_color TEXT NOT NULL DEFAULT '#10b981',
    type TEXT NOT NULL DEFAULT 'text',
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_messages_room_time ON messages(room_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`);

function seedDefaultRooms() {
  const defaults = [
    {
      id: 'majlis',
      title: 'المجلس العام',
      topic: 'سوالف يومية وتعارف في أجواء مريحة',
      category: 'اجتماعي',
      maxMembers: 20,
      micMode: 'open',
    },
    {
      id: 'tech',
      title: 'تقنية وبرمجة',
      topic: 'نقاشات حول تطوير الويب والتطبيقات والذكاء الاصطناعي',
      category: 'تقنية',
      maxMembers: 16,
      micMode: 'open',
    },
    {
      id: 'night',
      title: 'سهرة هادئة',
      topic: 'حديث مسائي خفيف وأجواء هادئة',
      category: 'استرخاء',
      maxMembers: 12,
      micMode: 'open',
    },
    {
      id: 'gaming',
      title: 'صالة الألعاب',
      topic: 'تشكيل فرق وتنسيق صوتي سريع أثناء اللعب',
      category: 'ألعاب',
      maxMembers: 16,
      micMode: 'open',
    },
  ];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO rooms (id, owner_id, title, topic, category, is_personal, is_private, password_hash, max_members, mic_mode, created_at)
    VALUES (?, NULL, ?, ?, ?, 0, 0, NULL, ?, ?, ?)
  `);

  const now = Date.now();
  for (const r of defaults) {
    insert.run(r.id, r.title, r.topic, r.category, r.maxMembers, r.micMode, now);
  }
}

seedDefaultRooms();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function createSession(userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(rawToken), userId, now, now + SESSION_TTL_MS);
  return { token: rawToken, expiresAt: now + SESSION_TTL_MS };
}

function getUserBySessionToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const row = db
    .prepare(`
      SELECT u.*, s.expires_at AS session_expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(hashToken(rawToken));

  if (!row) return null;
  if (row.session_expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
    return null;
  }
  return row;
}

function deleteSession(rawToken) {
  if (!rawToken) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

function pruneExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

setInterval(pruneExpiredSessions, 6 * 60 * 60 * 1000).unref();

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio || '',
    color: row.color,
    personalRoomId: row.personal_room_id,
    createdAt: row.created_at,
  };
}

function createUser({ username, displayName, password, color = '#10b981', bio = '' }) {
  const id = crypto.randomUUID();
  const cleanUser = username.toLowerCase();
  const personalRoomId = `u-${cleanUser}`.slice(0, 36);
  const now = Date.now();
  const pwHash = hashPassword(password);

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO users (id, username, display_name, bio, color, password_hash, personal_room_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, cleanUser, displayName, bio, color, pwHash, personalRoomId, now);

    db.prepare(`
      INSERT INTO rooms (id, owner_id, title, topic, category, is_personal, is_private, password_hash, max_members, mic_mode, created_at)
      VALUES (?, ?, ?, ?, 'شخصي', 1, 0, NULL, 16, 'open', ?)
    `).run(
      personalRoomId,
      id,
      `غرفة ${displayName}`,
      `الغرفة الشخصية لـ @${cleanUser} — أهلاً بالجميع`,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getUserById(id);
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

function getUserByUsername(username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').toLowerCase()) || null;
}

function updateUserProfile(userId, { displayName, bio, color }) {
  const user = getUserById(userId);
  if (!user) return null;
  const nextName = displayName !== undefined ? displayName : user.display_name;
  const nextBio = bio !== undefined ? bio : user.bio;
  const nextColor = color !== undefined ? color : user.color;

  db.prepare(`
    UPDATE users SET display_name = ?, bio = ?, color = ? WHERE id = ?
  `).run(nextName, nextBio, nextColor, userId);

  // Keep personal room title synced if user hasn't renamed it
  const personalRoom = getRoomById(user.personal_room_id);
  if (personalRoom && personalRoom.title === `غرفة ${user.display_name}`) {
    db.prepare('UPDATE rooms SET title = ? WHERE id = ?').run(`غرفة ${nextName}`, personalRoom.id);
  }

  return getUserById(userId);
}

function getAllRooms() {
  return db
    .prepare(`
      SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, u.color AS owner_color
      FROM rooms r
      LEFT JOIN users u ON u.id = r.owner_id
      ORDER BY r.is_personal ASC, (r.owner_id IS NOT NULL) ASC, r.created_at DESC
    `)
    .all();
}

function getRoomById(id) {
  return (
    db
      .prepare(`
        SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, u.color AS owner_color
        FROM rooms r
        LEFT JOIN users u ON u.id = r.owner_id
        WHERE r.id = ?
      `)
      .get(id) || null
  );
}

function createRoom({ id, ownerId, title, topic, category, isPrivate, password, maxMembers, micMode }) {
  const now = Date.now();
  const pwHash = isPrivate && password ? hashPassword(password) : null;
  db.prepare(`
    INSERT INTO rooms (id, owner_id, title, topic, category, is_personal, is_private, password_hash, max_members, mic_mode, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
  `).run(
    id,
    ownerId,
    title,
    topic,
    category,
    isPrivate ? 1 : 0,
    pwHash,
    maxMembers,
    micMode === 'stage' ? 'stage' : 'open',
    now
  );
  return getRoomById(id);
}

function updateRoom(id, { title, topic, category, isPrivate, password, maxMembers, micMode }) {
  const room = getRoomById(id);
  if (!room) return null;

  const nextPrivate = typeof isPrivate === 'boolean' ? (isPrivate ? 1 : 0) : room.is_private;
  let nextPwHash = room.password_hash;
  if (!nextPrivate) {
    nextPwHash = null;
  } else if (typeof password === 'string' && password.trim().length > 0) {
    nextPwHash = hashPassword(password.trim());
  }

  db.prepare(`
    UPDATE rooms
    SET title = ?, topic = ?, category = ?, is_private = ?, password_hash = ?, max_members = ?, mic_mode = ?
    WHERE id = ?
  `).run(
    title !== undefined ? title : room.title,
    topic !== undefined ? topic : room.topic,
    category !== undefined ? category : room.category,
    nextPrivate,
    nextPwHash,
    maxMembers !== undefined ? maxMembers : room.max_members,
    micMode !== undefined ? (micMode === 'stage' ? 'stage' : 'open') : room.mic_mode,
    id
  );
  return getRoomById(id);
}

function deleteRoom(id) {
  db.prepare('DELETE FROM rooms WHERE id = ? AND is_personal = 0').run(id);
}

function listUsersWithStats(currentUserId, search = '') {
  const q = `%${String(search || '').trim().toLowerCase()}%`;
  const rows = db
    .prepare(`
      SELECT u.*,
        (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS followers_count,
        (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id) AS following_count,
        EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = u.id) AS is_following
      FROM users u
      WHERE (? = '%%' OR lower(u.username) LIKE ? OR lower(u.display_name) LIKE ?)
      ORDER BY is_following DESC, u.created_at DESC
      LIMIT 80
    `)
    .all(currentUserId || '', q, q, q);

  return rows.map((r) => ({
    ...publicUser(r),
    followersCount: r.followers_count,
    followingCount: r.following_count,
    isFollowing: Boolean(r.is_following),
  }));
}

function toggleFollow(followerId, followingId) {
  if (!followerId || !followingId || followerId === followingId) {
    return { ok: false, following: false };
  }
  const existing = db
    .prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
    .get(followerId, followingId);
  if (existing) {
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(
      followerId,
      followingId
    );
    return { ok: true, following: false };
  }
  db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
    followerId,
    followingId,
    Date.now()
  );
  return { ok: true, following: true };
}

function getUserFollowIds(userId) {
  return db
    .prepare('SELECT following_id FROM follows WHERE follower_id = ?')
    .all(userId)
    .map((r) => r.following_id);
}

function getFollowCounts(userId) {
  const row = db
    .prepare(`
      SELECT
        (SELECT COUNT(*) FROM follows WHERE following_id = ?) AS followers_count,
        (SELECT COUNT(*) FROM follows WHERE follower_id = ?) AS following_count
    `)
    .get(userId, userId);
  return {
    followersCount: row ? row.followers_count : 0,
    followingCount: row ? row.following_count : 0,
  };
}

function saveMessage({ id, roomId, userId, senderName, senderColor, type = 'text', text, createdAt }) {
  db.prepare(`
    INSERT INTO messages (id, room_id, user_id, sender_name, sender_color, type, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, roomId, userId || null, senderName, senderColor || '#10b981', type, text, createdAt);

  // Keep only last 120 persisted messages per room
  db.prepare(`
    DELETE FROM messages
    WHERE room_id = ? AND id NOT IN (
      SELECT id FROM messages WHERE room_id = ? ORDER BY created_at DESC LIMIT 120
    )
  `).run(roomId, roomId);
}

function getRoomMessages(roomId, limit = 60) {
  return db
    .prepare(`
      SELECT * FROM messages
      WHERE room_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `)
    .all(roomId, limit)
    .reverse()
    .map((m) => ({
      id: m.id,
      roomId: m.room_id,
      senderId: m.user_id,
      senderName: m.sender_name,
      senderColor: m.sender_color,
      type: m.type,
      text: m.text,
      createdAt: m.created_at,
    }));
}

module.exports = {
  DB_PATH,
  hashPassword,
  verifyPassword,
  createSession,
  getUserBySessionToken,
  deleteSession,
  publicUser,
  createUser,
  getUserById,
  getUserByUsername,
  updateUserProfile,
  getAllRooms,
  getRoomById,
  createRoom,
  updateRoom,
  deleteRoom,
  listUsersWithStats,
  toggleFollow,
  getUserFollowIds,
  getFollowCounts,
  saveMessage,
  getRoomMessages,
};
