const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const store = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const MAX_VOICE_NOTE_BYTES = Number(process.env.MAX_VOICE_NOTE_BYTES) || 1_500_000;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGINS || '*';
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE = 'sada_session';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
]);

const ALLOWED_REACTIONS = new Set(['👏', '🔥', '❤️', '😂', '👍', '✨', '🎧']);
const USERNAME_RE = /^[a-z0-9_]{3,24}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '120kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 2 * 1024 * 1024,
  cors: {
    origin: ALLOWED_ORIGIN,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

// Runtime room state (live sockets, speaking states, voice notes)
const liveRooms = new Map(); // roomId -> { participants: Map<socketId, member>, voiceNotes: [] }
const onlineUsers = new Map(); // userId -> Set<socketId>

function getOrCreateLiveRoom(roomId) {
  let state = liveRooms.get(roomId);
  if (!state) {
    state = { participants: new Map(), voiceNotes: [] };
    liveRooms.set(roomId, state);
  }
  return state;
}

function cleanText(value, maxLen = 80) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanMessage(value, maxLen = 600) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function safeRoomSlug(raw) {
  const base = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return base || `room-${crypto.randomBytes(3).toString('hex')}`;
}

function parseCookies(header) {
  const result = {};
  if (!header || typeof header !== 'string') return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

function extractTokenFromReq(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || '';
}

function setSessionCookie(res, token) {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${30 * 24 * 60 * 60}`,
  ];
  if (IS_PROD) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(res) {
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (IS_PROD) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function requireAuth(req, res, next) {
  const token = extractTokenFromReq(req);
  const user = store.getUserBySessionToken(token);
  if (!user) {
    return res.status(401).json({ ok: false, error: 'يجب تسجيل الدخول أولاً.' });
  }
  req.user = user;
  req.sessionToken = token;
  return next();
}

function optionalAuth(req, _res, next) {
  const token = extractTokenFromReq(req);
  req.user = token ? store.getUserBySessionToken(token) : null;
  req.sessionToken = token || null;
  return next();
}

function getIceServers() {
  const servers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  if (process.env.TURN_URL) {
    const urls = process.env.TURN_URL.split(',').map((u) => u.trim()).filter(Boolean);
    const turnEntry = { urls };
    if (process.env.TURN_USERNAME) turnEntry.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turnEntry.credential = process.env.TURN_CREDENTIAL;
    servers.push(turnEntry);
  }
  return servers;
}

function serializeParticipant(p) {
  return {
    socketId: p.socketId,
    userId: p.userId,
    username: p.username,
    name: p.name,
    color: p.color,
    role: p.role, // 'host' | 'speaker' | 'listener'
    muted: Boolean(p.muted),
    deafened: Boolean(p.deafened),
    speaking: Boolean(p.speaking),
    handRaised: Boolean(p.handRaised),
    joinedAt: p.joinedAt,
  };
}

function serializeRoomSummary(roomRow, viewerUserId = null) {
  const live = liveRooms.get(roomRow.id);
  const members = live ? Array.from(live.participants.values()) : [];
  return {
    id: roomRow.id,
    ownerId: roomRow.owner_id,
    ownerUsername: roomRow.owner_username || null,
    ownerName: roomRow.owner_display_name || null,
    ownerColor: roomRow.owner_color || '#10b981',
    title: roomRow.title,
    topic: roomRow.topic,
    category: roomRow.category,
    isPersonal: Boolean(roomRow.is_personal),
    isPrivate: Boolean(roomRow.is_private),
    maxMembers: roomRow.max_members,
    micMode: roomRow.mic_mode,
    isOwner: Boolean(viewerUserId && roomRow.owner_id === viewerUserId),
    memberCount: members.length,
    speakingCount: members.filter((m) => m.speaking && !m.muted && m.role !== 'listener').length,
    previewMembers: members.slice(0, 4).map((m) => ({
      name: m.name,
      color: m.color,
    })),
    createdAt: roomRow.created_at,
  };
}

function getAllRoomSummaries(viewerUserId = null) {
  const rows = store.getAllRooms();
  return rows
    .map((row) => serializeRoomSummary(row, viewerUserId))
    .sort((a, b) => {
      if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
      if (a.isPersonal !== b.isPersonal) return a.isPersonal ? 1 : -1;
      if (a.ownerId !== b.ownerId) return a.ownerId ? 1 : -1;
      return b.createdAt - a.createdAt;
    });
}

function findUserActiveRoom(userId) {
  for (const [roomId, live] of liveRooms.entries()) {
    for (const member of live.participants.values()) {
      if (member.userId === userId) {
        const room = store.getRoomById(roomId);
        return room ? { id: room.id, title: room.title, isPrivate: Boolean(room.is_private) } : null;
      }
    }
  }
  return null;
}

function broadcastRooms() {
  io.emit('rooms:updated', getAllRoomSummaries(null));
}

function broadcastPresence() {
  const summary = {};
  for (const [userId, sockets] of onlineUsers.entries()) {
    if (sockets.size > 0) {
      summary[userId] = {
        online: true,
        activeRoom: findUserActiveRoom(userId),
      };
    }
  }
  io.emit('presence:updated', summary);
}

function getCombinedHistory(roomId) {
  const dbMsgs = store.getRoomMessages(roomId, 60);
  const live = liveRooms.get(roomId);
  const voiceMsgs = live ? live.voiceNotes : [];
  return [...dbMsgs, ...voiceMsgs]
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-80);
}

function leaveCurrentRoom(socket, { silent = false } = {}) {
  const roomId = socket.data.roomId;
  if (!roomId) return;

  socket.leave(roomId);
  socket.data.roomId = null;

  const live = liveRooms.get(roomId);
  if (!live) return;

  const departed = live.participants.get(socket.id);
  live.participants.delete(socket.id);

  if (departed && !silent) {
    socket.to(roomId).emit('peer:left', {
      socketId: socket.id,
      userId: departed.userId,
      name: departed.name,
    });
    const sysMsg = {
      id: crypto.randomUUID(),
      type: 'system',
      text: `غادر ${departed.name} الغرفة`,
      createdAt: Date.now(),
    };
    socket.to(roomId).emit('chat:message', sysMsg);
  }

  broadcastRooms();
  broadcastPresence();
}

/* ==================== REST API ==================== */

app.get('/api/health', (_req, res) => {
  let activeUsers = 0;
  for (const live of liveRooms.values()) activeUsers += live.participants.size;
  res.json({
    ok: true,
    rooms: store.getAllRooms().length,
    onlineUsers: onlineUsers.size,
    activeInRooms: activeUsers,
    turnConfigured: Boolean(process.env.TURN_URL),
    uptimeSec: Math.floor(process.uptime()),
  });
});

app.get('/api/ice-servers', (_req, res) => {
  res.json({ iceServers: getIceServers() });
});

app.post('/api/auth/register', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const displayName = cleanText(req.body?.displayName, 28);
  const password = String(req.body?.password || '');
  const color = HEX_COLOR_RE.test(req.body?.color || '') ? req.body.color : '#10b981';

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({
      ok: false,
      error: 'اسم المستخدم يجب أن يكون 3 إلى 24 حرفاً إنجليزياً أو رقماً أو شرطة سفلية (_) فقط.',
    });
  }
  if (!displayName || displayName.length < 2) {
    return res.status(400).json({ ok: false, error: 'يرجى إدخال اسم عرض صحيح (حرفان على الأقل).' });
  }
  if (password.length < 6) {
    return res.status(400).json({ ok: false, error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' });
  }
  if (store.getUserByUsername(username)) {
    return res.status(409).json({ ok: false, error: 'اسم المستخدم مستخدم بالفعل، اختر اسماً آخر.' });
  }

  try {
    const userRow = store.createUser({ username, displayName, password, color });
    const session = store.createSession(userRow.id);
    setSessionCookie(res, session.token);

    const personalRoom = store.getRoomById(userRow.personal_room_id);
    broadcastRooms();

    return res.status(201).json({
      ok: true,
      token: session.token,
      user: { ...store.publicUser(userRow), ...store.getFollowCounts(userRow.id) },
      personalRoom: personalRoom ? serializeRoomSummary(personalRoom, userRow.id) : null,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'تعذّر إنشاء الحساب حالياً.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!username || !password) {
    return res.status(400).json({ ok: false, error: 'أدخل اسم المستخدم وكلمة المرور.' });
  }

  const userRow = store.getUserByUsername(username);
  if (!userRow || !store.verifyPassword(password, userRow.password_hash)) {
    return res.status(401).json({ ok: false, error: 'بيانات الدخول غير صحيحة.' });
  }

  const session = store.createSession(userRow.id);
  setSessionCookie(res, session.token);
  const personalRoom = store.getRoomById(userRow.personal_room_id);

  return res.json({
    ok: true,
    token: session.token,
    user: { ...store.publicUser(userRow), ...store.getFollowCounts(userRow.id) },
    personalRoom: personalRoom ? serializeRoomSummary(personalRoom, userRow.id) : null,
  });
});

app.post('/api/auth/logout', optionalAuth, (req, res) => {
  if (req.sessionToken) store.deleteSession(req.sessionToken);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const personalRoom = store.getRoomById(req.user.personal_room_id);
  res.json({
    ok: true,
    user: { ...store.publicUser(req.user), ...store.getFollowCounts(req.user.id) },
    personalRoom: personalRoom ? serializeRoomSummary(personalRoom, req.user.id) : null,
    followingIds: store.getUserFollowIds(req.user.id),
  });
});

app.patch('/api/profile', requireAuth, (req, res) => {
  const displayName = req.body?.displayName !== undefined ? cleanText(req.body.displayName, 28) : undefined;
  const bio = req.body?.bio !== undefined ? cleanText(req.body.bio, 120) : undefined;
  const color =
    req.body?.color !== undefined && HEX_COLOR_RE.test(req.body.color) ? req.body.color : undefined;

  if (displayName !== undefined && displayName.length < 2) {
    return res.status(400).json({ ok: false, error: 'اسم العرض يجب أن يكون حرفين على الأقل.' });
  }

  const updated = store.updateUserProfile(req.user.id, { displayName, bio, color });
  const personalRoom = store.getRoomById(updated.personal_room_id);

  // Sync name/color inside active sockets of this user
  for (const [roomId, live] of liveRooms.entries()) {
    for (const member of live.participants.values()) {
      if (member.userId === updated.id) {
        member.name = updated.display_name;
        member.color = updated.color;
        io.to(roomId).emit('peer:updated', serializeParticipant(member));
      }
    }
  }
  broadcastRooms();

  return res.json({
    ok: true,
    user: { ...store.publicUser(updated), ...store.getFollowCounts(updated.id) },
    personalRoom: personalRoom ? serializeRoomSummary(personalRoom, updated.id) : null,
  });
});

app.get('/api/rooms', optionalAuth, (req, res) => {
  res.json({ ok: true, rooms: getAllRoomSummaries(req.user?.id || null) });
});

app.post('/api/rooms', requireAuth, (req, res) => {
  const title = cleanText(req.body?.title, 48);
  if (!title) {
    return res.status(400).json({ ok: false, error: 'يرجى إدخال اسم للغرفة.' });
  }

  const topic = cleanText(req.body?.topic, 120) || 'غرفة صوتية مفتوحة للنقاش';
  const category = cleanText(req.body?.category, 24) || 'اجتماعي';
  const maxMembers = Math.min(24, Math.max(2, Number(req.body?.maxMembers) || 12));
  const micMode = req.body?.micMode === 'stage' ? 'stage' : 'open';
  const isPrivate = Boolean(req.body?.isPrivate);
  const password = String(req.body?.password || '').trim();

  if (isPrivate && password.length < 3) {
    return res.status(400).json({ ok: false, error: 'كلمة مرور الغرفة الخاصة يجب أن تكون 3 أحرف على الأقل.' });
  }

  let id = safeRoomSlug(req.body?.id || `r-${crypto.randomBytes(4).toString('hex')}`);
  if (store.getRoomById(id)) {
    id = `${id.slice(0, 22)}-${crypto.randomBytes(2).toString('hex')}`;
  }

  const created = store.createRoom({
    id,
    ownerId: req.user.id,
    title,
    topic,
    category,
    isPrivate,
    password,
    maxMembers,
    micMode,
  });

  broadcastRooms();
  return res.status(201).json({ ok: true, room: serializeRoomSummary(created, req.user.id) });
});

app.patch('/api/rooms/:id', requireAuth, (req, res) => {
  const room = store.getRoomById(req.params.id);
  if (!room) return res.status(404).json({ ok: false, error: 'الغرفة غير موجودة.' });
  if (room.owner_id !== req.user.id) {
    return res.status(403).json({ ok: false, error: 'صاحب الغرفة فقط يمكنه تعديل إعداداتها.' });
  }

  const title = req.body?.title !== undefined ? cleanText(req.body.title, 48) : undefined;
  const topic = req.body?.topic !== undefined ? cleanText(req.body.topic, 120) : undefined;
  const category = req.body?.category !== undefined ? cleanText(req.body.category, 24) : undefined;
  const maxMembers =
    req.body?.maxMembers !== undefined
      ? Math.min(24, Math.max(2, Number(req.body.maxMembers) || room.max_members))
      : undefined;
  const micMode = req.body?.micMode !== undefined ? req.body.micMode : undefined;
  const isPrivate = typeof req.body?.isPrivate === 'boolean' ? req.body.isPrivate : undefined;
  const password = typeof req.body?.password === 'string' ? req.body.password : undefined;

  if (isPrivate === true && !room.password_hash && (!password || password.trim().length < 3)) {
    return res.status(400).json({ ok: false, error: 'أدخل كلمة مرور من 3 أحرف على الأقل لحماية الغرفة.' });
  }

  const updated = store.updateRoom(room.id, {
    title: title || room.title,
    topic,
    category,
    isPrivate,
    password,
    maxMembers,
    micMode,
  });

  const summary = serializeRoomSummary(updated, req.user.id);
  io.to(room.id).emit('room:settings_updated', summary);
  broadcastRooms();
  return res.json({ ok: true, room: summary });
});

app.delete('/api/rooms/:id', requireAuth, (req, res) => {
  const room = store.getRoomById(req.params.id);
  if (!room) return res.status(404).json({ ok: false, error: 'الغرفة غير موجودة.' });
  if (room.owner_id !== req.user.id) {
    return res.status(403).json({ ok: false, error: 'لا تملك صلاحية حذف هذه الغرفة.' });
  }
  if (room.is_personal) {
    return res.status(400).json({ ok: false, error: 'لا يمكن حذف غرفتك الشخصية.' });
  }

  io.to(room.id).emit('room:closed', { roomId: room.id, title: room.title });
  liveRooms.delete(room.id);
  store.deleteRoom(room.id);
  broadcastRooms();
  broadcastPresence();
  return res.json({ ok: true });
});

app.get('/api/users', requireAuth, (req, res) => {
  const q = String(req.query.q || '');
  const list = store.listUsersWithStats(req.user.id, q).map((u) => ({
    ...u,
    online: Boolean(onlineUsers.get(u.id)?.size),
    activeRoom: findUserActiveRoom(u.id),
  }));
  res.json({ ok: true, users: list });
});

app.post('/api/users/:id/follow', requireAuth, (req, res) => {
  const target = store.getUserById(req.params.id);
  if (!target) return res.status(404).json({ ok: false, error: 'المستخدم غير موجود.' });
  const result = store.toggleFollow(req.user.id, target.id);
  if (!result.ok) {
    return res.status(400).json({ ok: false, error: 'لا يمكنك متابعة نفسك.' });
  }
  res.json({ ok: true, following: result.following });
});

// Support /@username direct invite links to a user's personal room
app.get('/@:username', (req, res) => {
  const user = store.getUserByUsername(req.params.username);
  if (user) {
    return res.redirect(`/?room=${encodeURIComponent(user.personal_room_id)}`);
  }
  return res.redirect('/');
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
    return next();
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

/* ==================== SOCKET.IO AUTH & EVENTS ==================== */

io.use((socket, next) => {
  const authToken = socket.handshake.auth?.token;
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const token = authToken || cookies[SESSION_COOKIE] || '';
  const user = store.getUserBySessionToken(token);
  if (!user) {
    return next(new Error('AUTH_REQUIRED'));
  }
  socket.user = user;
  return next();
});

io.on('connection', (socket) => {
  const userId = socket.user.id;
  if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
  onlineUsers.get(userId).add(socket.id);

  socket.data.roomId = null;
  socket.emit('rooms:updated', getAllRoomSummaries(userId));
  broadcastPresence();

  socket.on('room:join', (payload = {}, ack) => {
    const roomId = cleanText(payload.roomId, 48);
    const roomRow = store.getRoomById(roomId);
    if (!roomRow) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الغرفة غير موجودة.' });
      return;
    }

    const isOwner = roomRow.owner_id === userId;
    if (roomRow.is_private && !isOwner) {
      const providedPw = String(payload.password || '');
      if (!roomRow.password_hash || !store.verifyPassword(providedPw, roomRow.password_hash)) {
        if (typeof ack === 'function') {
          ack({ ok: false, code: 'PASSWORD_REQUIRED', error: 'كلمة مرور الغرفة غير صحيحة.' });
        }
        return;
      }
    }

    const live = getOrCreateLiveRoom(roomId);
    if (!live.participants.has(socket.id) && live.participants.size >= roomRow.max_members) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الغرفة ممتلئة حالياً.' });
      return;
    }

    if (socket.data.roomId && socket.data.roomId !== roomId) {
      leaveCurrentRoom(socket);
    }

    const freshUser = store.getUserById(userId) || socket.user;
    socket.user = freshUser;

    const role = isOwner ? 'host' : roomRow.mic_mode === 'stage' ? 'listener' : 'speaker';
    const startsMuted = role === 'listener' ? true : Boolean(payload.muted);

    const participant = {
      socketId: socket.id,
      userId: freshUser.id,
      username: freshUser.username,
      name: freshUser.display_name,
      color: freshUser.color,
      role,
      muted: startsMuted,
      deafened: Boolean(payload.deafened),
      speaking: false,
      handRaised: false,
      joinedAt: Date.now(),
    };

    const existingPeers = Array.from(live.participants.values()).map(serializeParticipant);
    live.participants.set(socket.id, participant);
    socket.data.roomId = roomId;
    socket.join(roomId);

    const sysMsg = {
      id: crypto.randomUUID(),
      type: 'system',
      text: `انضم ${freshUser.display_name} إلى الغرفة`,
      createdAt: Date.now(),
    };
    socket.to(roomId).emit('peer:joined', serializeParticipant(participant));
    socket.to(roomId).emit('chat:message', sysMsg);

    broadcastRooms();
    broadcastPresence();

    if (typeof ack === 'function') {
      ack({
        ok: true,
        room: serializeRoomSummary(roomRow, userId),
        self: serializeParticipant(participant),
        peers: existingPeers,
        messages: getCombinedHistory(roomId),
      });
    }
  });

  socket.on('room:leave', (ack) => {
    leaveCurrentRoom(socket);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('signal', (payload = {}) => {
    const roomId = socket.data.roomId;
    const targetSocketId = typeof payload.to === 'string' ? payload.to : '';
    if (!roomId || !targetSocketId || !payload.data) return;

    const live = liveRooms.get(roomId);
    if (!live || !live.participants.has(targetSocketId)) return;

    io.to(targetSocketId).emit('signal', {
      from: socket.id,
      data: payload.data,
    });
  });

  socket.on('peer:state', (payload = {}) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const live = liveRooms.get(roomId);
    const member = live?.participants.get(socket.id);
    if (!member) return;

    if (typeof payload.muted === 'boolean') {
      member.muted = member.role === 'listener' ? true : payload.muted;
    }
    if (typeof payload.deafened === 'boolean') member.deafened = payload.deafened;
    if (typeof payload.speaking === 'boolean') {
      member.speaking = member.role !== 'listener' && !member.muted && payload.speaking;
    }
    if (typeof payload.handRaised === 'boolean') member.handRaised = payload.handRaised;

    io.to(roomId).emit('peer:updated', serializeParticipant(member));
    if (typeof payload.speaking === 'boolean') broadcastRooms();
  });

  // Host moderation controls
  function ensureHost(roomId) {
    const roomRow = store.getRoomById(roomId);
    return roomRow && roomRow.owner_id === userId ? roomRow : null;
  }

  socket.on('mod:promote', ({ targetSocketId }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !ensureHost(roomId)) return;
    const live = liveRooms.get(roomId);
    const target = live?.participants.get(targetSocketId);
    if (!target || target.role === 'host') return;
    target.role = 'speaker';
    target.muted = false;
    target.handRaised = false;
    io.to(roomId).emit('peer:updated', serializeParticipant(target));
    io.to(targetSocketId).emit('mod:notice', { text: 'تم منحك الميكروفون من المضيف! يمكنك التحدث الآن.' });
  });

  socket.on('mod:demote', ({ targetSocketId }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !ensureHost(roomId)) return;
    const live = liveRooms.get(roomId);
    const target = live?.participants.get(targetSocketId);
    if (!target || target.role === 'host') return;
    target.role = 'listener';
    target.muted = true;
    target.speaking = false;
    io.to(roomId).emit('peer:updated', serializeParticipant(target));
    io.to(targetSocketId).emit('mod:notice', { text: 'تم نقلك إلى قائمة المستمعين بواسطة المضيف.' });
  });

  socket.on('mod:mute', ({ targetSocketId }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !ensureHost(roomId)) return;
    const live = liveRooms.get(roomId);
    const target = live?.participants.get(targetSocketId);
    if (!target || target.role === 'host') return;
    target.muted = true;
    target.speaking = false;
    io.to(roomId).emit('peer:updated', serializeParticipant(target));
    io.to(targetSocketId).emit('mod:force_mute');
  });

  socket.on('mod:kick', ({ targetSocketId }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !ensureHost(roomId)) return;
    const targetSocket = io.sockets.sockets.get(targetSocketId);
    if (!targetSocket || targetSocket.id === socket.id) return;
    io.to(targetSocketId).emit('mod:kicked', { roomId });
    leaveCurrentRoom(targetSocket);
  });

  socket.on('chat:message', (payload = {}, ack) => {
    const roomId = socket.data.roomId;
    if (!roomId) {
      if (typeof ack === 'function') ack({ ok: false, error: 'غير متصل بغرفة.' });
      return;
    }
    const live = liveRooms.get(roomId);
    const member = live?.participants.get(socket.id);
    if (!member) return;

    const text = cleanMessage(payload.text, 600);
    if (!text) return;

    const msg = {
      id: crypto.randomUUID(),
      roomId,
      type: 'text',
      senderId: member.userId,
      senderName: member.name,
      senderColor: member.color,
      text,
      createdAt: Date.now(),
    };

    store.saveMessage({
      id: msg.id,
      roomId,
      userId: member.userId,
      senderName: member.name,
      senderColor: member.color,
      type: 'text',
      text,
      createdAt: msg.createdAt,
    });

    io.to(roomId).emit('chat:message', msg);
    if (typeof ack === 'function') ack({ ok: true, message: msg });
  });

  socket.on('chat:voice', (payload = {}, ack) => {
    const roomId = socket.data.roomId;
    if (!roomId) {
      if (typeof ack === 'function') ack({ ok: false, error: 'غير متصل بغرفة.' });
      return;
    }
    const live = liveRooms.get(roomId);
    const member = live?.participants.get(socket.id);
    if (!member) return;

    const mime = cleanText(payload.mimeType, 60).toLowerCase();
    const audioBase64 = typeof payload.audio === 'string' ? payload.audio : '';
    const durationSec = Math.min(60, Math.max(0.5, Number(payload.durationSec) || 1));

    if (!ALLOWED_AUDIO_MIMES.has(mime)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'صيغة الصوت غير مدعومة.' });
      return;
    }
    const approxBytes = Math.floor((audioBase64.length * 3) / 4);
    if (!audioBase64 || approxBytes > MAX_VOICE_NOTE_BYTES) {
      if (typeof ack === 'function') ack({ ok: false, error: 'حجم الرسالة الصوتية كبير جداً.' });
      return;
    }

    const msg = {
      id: crypto.randomUUID(),
      roomId,
      type: 'voice',
      senderId: member.userId,
      senderName: member.name,
      senderColor: member.color,
      mimeType: mime,
      audio: audioBase64,
      durationSec: Number(durationSec.toFixed(1)),
      createdAt: Date.now(),
    };

    live.voiceNotes.push(msg);
    if (live.voiceNotes.length > 25) live.voiceNotes.shift();

    io.to(roomId).emit('chat:message', msg);
    if (typeof ack === 'function') ack({ ok: true, message: msg });
  });

  socket.on('room:reaction', (payload = {}) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const live = liveRooms.get(roomId);
    const member = live?.participants.get(socket.id);
    if (!member) return;

    const emoji = String(payload.emoji || '');
    if (!ALLOWED_REACTIONS.has(emoji)) return;

    io.to(roomId).emit('room:reaction', {
      id: crypto.randomUUID(),
      senderId: member.userId,
      senderName: member.name,
      emoji,
    });
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
    const set = onlineUsers.get(userId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) onlineUsers.delete(userId);
    }
    broadcastPresence();
  });
});

server.listen(PORT, () => {
  console.log(`Sada v2 voice rooms server listening on http://localhost:${PORT}`);
});

function shutdown() {
  io.close();
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
