(function () {
  const state = {
    token: localStorage.getItem('sada_token') || '',
    user: null,
    personalRoom: null,
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ],
    socket: null,
    connected: false,
    audioPrefs: {
      inputId: localStorage.getItem('sada_input') || '',
      outputId: localStorage.getItem('sada_output') || '',
      noiseSuppression: localStorage.getItem('sada_noise') !== '0',
      echoCancellation: localStorage.getItem('sada_echo') !== '0',
      autoGainControl: localStorage.getItem('sada_gain') !== '0',
      chimes: localStorage.getItem('sada_chimes') !== '0',
    },
    rooms: [],
    users: [],
    presence: {},
    selectedCategory: 'الكل',
    searchQuery: '',
    userSearchQuery: '',
    regColor: '#10b981',
    editColor: '#10b981',
    editingRoomId: null,
    pendingPrivateRoomId: null,
    deferredInstallPrompt: null,
    activeRoom: null,
    selfSocketId: null,
    selfRole: 'speaker',
    peers: new Map(), // socketId -> participant
    peerConnections: new Map(), // socketId -> RTCPeerConnection
    remoteAudioEls: new Map(), // socketId -> HTMLAudioElement
    localStream: null,
    muted: false,
    deafened: false,
    handRaised: false,
    pttEnabled: false,
    pttActive: false,
    speaking: false,
    callTimerInterval: null,
    callStartedAt: 0,
    recTimerInterval: null,
    recStartedAt: 0,
    isRecordingNote: false,
    activeAudioEl: null,
    activePlayBtn: null,
    lobbyTestActive: false,
    settingsLoopbackActive: false,
  };

  const $ = (id) => document.getElementById(id);

  const el = {
    authView: $('authView'),
    mainShell: $('mainShell'),
    loginForm: $('loginForm'),
    loginUsername: $('loginUsername'),
    loginPassword: $('loginPassword'),
    loginError: $('loginError'),
    registerForm: $('registerForm'),
    regDisplayName: $('regDisplayName'),
    regUsername: $('regUsername'),
    regPassword: $('regPassword'),
    regError: $('regError'),
    authInstallBtn: $('authInstallBtn'),
    installAppBtn: $('installAppBtn'),
    iosInstallHint: $('iosInstallHint'),
    connectionStatus: $('connectionStatus'),
    lobbyView: $('lobbyView'),
    roomView: $('roomView'),
    personalRoomAvatar: $('personalRoomAvatar'),
    personalRoomTitle: $('personalRoomTitle'),
    personalRoomHandle: $('personalRoomHandle'),
    copyMyRoomLinkBtn: $('copyMyRoomLinkBtn'),
    enterMyRoomBtn: $('enterMyRoomBtn'),
    roomsGrid: $('roomsGrid'),
    roomsEmpty: $('roomsEmpty'),
    roomSearchInput: $('roomSearchInput'),
    usersGrid: $('usersGrid'),
    usersEmpty: $('usersEmpty'),
    userSearchInput: $('userSearchInput'),
    profileAvatarBig: $('profileAvatarBig'),
    profileDisplayNameLabel: $('profileDisplayNameLabel'),
    profileUsernameLabel: $('profileUsernameLabel'),
    followersCount: $('followersCount'),
    followingCount: $('followingCount'),
    profileEditForm: $('profileEditForm'),
    editDisplayName: $('editDisplayName'),
    editBio: $('editBio'),
    logoutBtn: $('logoutBtn'),
    quickMicTestBtn: $('quickMicTestBtn'),
    lobbyMicMeter: $('lobbyMicMeter'),
    lobbyWaveCanvas: $('lobbyWaveCanvas'),
    openCreateRoomBtn: $('openCreateRoomBtn'),
    emptyCreateBtn: $('emptyCreateBtn'),
    createRoomModal: $('createRoomModal'),
    createRoomTitle: $('createRoomTitle'),
    createRoomForm: $('createRoomForm'),
    newRoomTitle: $('newRoomTitle'),
    newRoomTopic: $('newRoomTopic'),
    newRoomCategory: $('newRoomCategory'),
    newRoomMax: $('newRoomMax'),
    newRoomMicMode: $('newRoomMicMode'),
    newRoomPrivate: $('newRoomPrivate'),
    newRoomPasswordWrap: $('newRoomPasswordWrap'),
    newRoomPassword: $('newRoomPassword'),
    deleteRoomBtn: $('deleteRoomBtn'),
    saveRoomSubmitBtn: $('saveRoomSubmitBtn'),
    roomPassModal: $('roomPassModal'),
    roomPassForm: $('roomPassForm'),
    joinRoomPassword: $('joinRoomPassword'),
    openAudioSettingsBtn: $('openAudioSettingsBtn'),
    micSelect: $('micSelect'),
    speakerSelect: $('speakerSelect'),
    optNoise: $('optNoise'),
    optEcho: $('optEcho'),
    optGain: $('optGain'),
    optChimes: $('optChimes'),
    toggleLoopbackBtn: $('toggleLoopbackBtn'),
    settingsWaveCanvas: $('settingsWaveCanvas'),
    activeRoomTitle: $('activeRoomTitle'),
    activeRoomCategory: $('activeRoomCategory'),
    activeRoomLockBadge: $('activeRoomLockBadge'),
    activeRoomModeBadge: $('activeRoomModeBadge'),
    activeRoomTopic: $('activeRoomTopic'),
    callTimer: $('callTimer'),
    roomSettingsBtn: $('roomSettingsBtn'),
    copyInviteBtn: $('copyInviteBtn'),
    toggleChatMobileBtn: $('toggleChatMobileBtn'),
    closeChatMobileBtn: $('closeChatMobileBtn'),
    unreadBadge: $('unreadBadge'),
    micNoticeBanner: $('micNoticeBanner'),
    micNoticeText: $('micNoticeText'),
    retryMicBtn: $('retryMicBtn'),
    speakersGrid: $('speakersGrid'),
    listenersSection: $('listenersSection'),
    listenersGrid: $('listenersGrid'),
    reactionOverlay: $('reactionOverlay'),
    selfMeterCanvas: $('selfMeterCanvas'),
    muteBtn: $('muteBtn'),
    deafenBtn: $('deafenBtn'),
    pttBtn: $('pttBtn'),
    handBtn: $('handBtn'),
    handBtnLabel: $('handBtnLabel'),
    reactionBtn: $('reactionBtn'),
    reactionMenu: $('reactionMenu'),
    leaveRoomBtn: $('leaveRoomBtn'),
    chatPanel: $('chatPanel'),
    roomMemberCountLabel: $('roomMemberCountLabel'),
    chatMessages: $('chatMessages'),
    chatForm: $('chatForm'),
    chatInput: $('chatInput'),
    recordVoiceBtn: $('recordVoiceBtn'),
    voiceRecBar: $('voiceRecBar'),
    voiceRecTimer: $('voiceRecTimer'),
    cancelVoiceRecBtn: $('cancelVoiceRecBtn'),
    sendVoiceRecBtn: $('sendVoiceRecBtn'),
    toastStack: $('toastStack'),
    remoteAudioContainer: $('remoteAudioContainer'),
  };

  function getInitial(name) {
    const clean = String(name || 'م').trim();
    return clean ? clean.charAt(0).toUpperCase() : 'م';
  }

  function formatDuration(sec) {
    const total = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    } catch (_e) {
      return '';
    }
  }

  function showToast(message, variant = 'info') {
    const t = document.createElement('div');
    t.className = `toast ${variant === 'error' ? 'is-error' : variant === 'success' ? 'is-success' : ''}`;
    t.textContent = message;
    el.toastStack.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  async function api(url, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(url, { ...opts, headers, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({ ok: false, error: 'خطأ في الاتصال بالخادم.' }));
    if (!res.ok) throw new Error(data.error || 'حدث خطأ غير متوقع.');
    return data;
  }

  function getAudioConstraints() {
    const c = {
      noiseSuppression: state.audioPrefs.noiseSuppression,
      echoCancellation: state.audioPrefs.echoCancellation,
      autoGainControl: state.audioPrefs.autoGainControl,
    };
    if (state.audioPrefs.inputId) c.deviceId = { exact: state.audioPrefs.inputId };
    return c;
  }

  function saveAudioPrefs() {
    localStorage.setItem('sada_input', state.audioPrefs.inputId);
    localStorage.setItem('sada_output', state.audioPrefs.outputId);
    localStorage.setItem('sada_noise', state.audioPrefs.noiseSuppression ? '1' : '0');
    localStorage.setItem('sada_echo', state.audioPrefs.echoCancellation ? '1' : '0');
    localStorage.setItem('sada_gain', state.audioPrefs.autoGainControl ? '1' : '0');
    localStorage.setItem('sada_chimes', state.audioPrefs.chimes ? '1' : '0');
    window.SadaAudio.chimesEnabled = state.audioPrefs.chimes;
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
    if (id === 'audioSettingsModal' && state.settingsLoopbackActive) stopSettingsLoopback();
  }

  function showAuthView() {
    el.mainShell.classList.add('hidden');
    el.authView.classList.remove('hidden');
  }

  function showMainShell() {
    el.authView.classList.add('hidden');
    el.mainShell.classList.remove('hidden');
    renderProfile();
    renderPersonalRoom();
  }

  function renderProfile() {
    if (!state.user) return;
    el.profileAvatarBig.textContent = getInitial(state.user.displayName);
    el.profileAvatarBig.style.background = state.user.color;
    el.profileDisplayNameLabel.textContent = state.user.displayName;
    el.profileUsernameLabel.textContent = `@${state.user.username}`;
    el.followersCount.textContent = String(state.user.followersCount || 0);
    el.followingCount.textContent = String(state.user.followingCount || 0);
    el.editDisplayName.value = state.user.displayName;
    el.editBio.value = state.user.bio || '';
    state.editColor = state.user.color;
    document.querySelectorAll('#editSwatches .swatch').forEach((s) => {
      s.classList.toggle('is-active', s.dataset.color === state.editColor);
    });
  }

  function renderPersonalRoom() {
    if (!state.user) return;
    el.personalRoomAvatar.textContent = getInitial(state.user.displayName);
    el.personalRoomAvatar.style.background = state.user.color;
    el.personalRoomTitle.textContent = state.personalRoom ? state.personalRoom.title : `غرفة ${state.user.displayName}`;
    el.personalRoomHandle.textContent = `/@${state.user.username}`;
  }

  function renderRooms() {
    const q = state.searchQuery.toLowerCase();
    const filtered = state.rooms.filter((room) => {
      const catOk =
        state.selectedCategory === 'الكل' ||
        (state.selectedCategory === 'شخصي' ? room.isPersonal : room.category === state.selectedCategory);
      const qOk =
        !q ||
        room.title.toLowerCase().includes(q) ||
        room.topic.toLowerCase().includes(q) ||
        (room.ownerUsername && room.ownerUsername.toLowerCase().includes(q)) ||
        (room.ownerName && room.ownerName.toLowerCase().includes(q));
      return catOk && qOk;
    });

    el.roomsGrid.innerHTML = '';
    el.roomsEmpty.classList.toggle('hidden', filtered.length > 0);

    for (const room of filtered) {
      const isMine = state.user && room.ownerId === state.user.id;
      const card = document.createElement('article');
      card.className = 'room-card';

      const top = document.createElement('div');
      top.className = 'room-card-top';
      const badgeRow = document.createElement('div');
      badgeRow.className = 'badge-row';

      const cat = document.createElement('span');
      cat.className = `category-label ${room.isPersonal ? 'personal-badge' : ''}`;
      cat.textContent = room.isPersonal ? 'غرفة شخصية' : room.category;
      badgeRow.appendChild(cat);

      if (room.isPrivate) {
        const lock = document.createElement('span');
        lock.className = 'category-label lock-badge';
        lock.textContent = '🔒 خاصة';
        badgeRow.appendChild(lock);
      }

      if (room.micMode === 'stage') {
        const st = document.createElement('span');
        st.className = 'category-label';
        st.textContent = 'منصة';
        badgeRow.appendChild(st);
      }

      const count = document.createElement('span');
      count.className = `live-count ${room.memberCount > 0 ? 'has-users' : ''}`;
      const dot = document.createElement('span');
      dot.className = 'live-dot';
      const countText = document.createElement('span');
      countText.textContent =
        room.memberCount > 0 ? `${room.memberCount} / ${room.maxMembers}` : `متاح (${room.maxMembers})`;
      count.append(dot, countText);
      top.append(badgeRow, count);

      const body = document.createElement('div');
      body.className = 'room-card-body';
      const title = document.createElement('h3');
      title.textContent = room.title;
      const topic = document.createElement('p');
      topic.textContent = room.topic;
      body.append(title, topic);
      if (room.ownerName) {
        const ownerMeta = document.createElement('div');
        ownerMeta.className = 'room-owner-meta';
        ownerMeta.textContent = isMine ? 'مضيف الغرفة: أنت' : `المضيف: ${room.ownerName} (@${room.ownerUsername})`;
        body.appendChild(ownerMeta);
      }

      const foot = document.createElement('div');
      foot.className = 'room-card-foot';

      if (room.previewMembers && room.previewMembers.length > 0) {
        const stack = document.createElement('div');
        stack.className = 'avatar-stack';
        room.previewMembers.forEach((m) => {
          const av = document.createElement('span');
          av.className = 'mini-av';
          av.style.background = m.color;
          av.textContent = getInitial(m.name);
          av.title = m.name;
          stack.appendChild(av);
        });
        foot.appendChild(stack);
      } else {
        const hint = document.createElement('span');
        hint.className = 'empty-hint-text';
        hint.textContent = room.isPrivate ? 'مقفلة بكلمة مرور' : 'ابدأ الحديث';
        foot.appendChild(hint);
      }

      const btns = document.createElement('div');
      btns.style.display = 'flex';
      btns.style.gap = '6px';
      if (isMine) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-subtle btn-xs';
        editBtn.textContent = 'تعديل';
        editBtn.addEventListener('click', () => openRoomEditor(room));
        btns.appendChild(editBtn);
      }
      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'btn btn-primary btn-xs';
      joinBtn.textContent = 'انضمام';
      joinBtn.addEventListener('click', () => attemptJoinRoom(room));
      btns.appendChild(joinBtn);
      foot.appendChild(btns);

      card.append(top, body, foot);
      el.roomsGrid.appendChild(card);
    }
  }

  async function loadUsers() {
    try {
      const data = await api(`/api/users?q=${encodeURIComponent(state.userSearchQuery)}`);
      state.users = data.users || [];
      renderUsers();
    } catch (_e) {}
  }

  function renderUsers() {
    el.usersGrid.innerHTML = '';
    const list = state.users.filter((u) => !state.user || u.id !== state.user.id);
    el.usersEmpty.classList.toggle('hidden', list.length > 0);

    for (const u of list) {
      const liveInfo = state.presence[u.id];
      const online = liveInfo ? liveInfo.online : u.online;
      const activeRoom = liveInfo ? liveInfo.activeRoom : u.activeRoom;

      const card = document.createElement('div');
      card.className = 'user-card';

      const head = document.createElement('div');
      head.className = 'user-card-head';
      const av = document.createElement('div');
      av.className = 'avatar-circle avatar-md';
      av.style.background = u.color;
      av.textContent = getInitial(u.displayName);

      const info = document.createElement('div');
      info.className = 'user-card-info';
      const nameRow = document.createElement('h3');
      nameRow.textContent = u.displayName;
      if (online) {
        const dot = document.createElement('span');
        dot.className = 'online-dot';
        dot.title = 'متصل الآن';
        nameRow.appendChild(dot);
      }
      const handle = document.createElement('p');
      handle.dir = 'ltr';
      handle.textContent = `@${u.username} · ${u.followersCount} متابع`;
      info.append(nameRow, handle);
      head.append(av, info);
      card.appendChild(head);

      if (u.bio) {
        const bio = document.createElement('p');
        bio.className = 'user-card-bio';
        bio.textContent = u.bio;
        card.appendChild(bio);
      }

      if (activeRoom) {
        const st = document.createElement('div');
        st.className = 'user-card-status';
        st.textContent = `● يتواجد الآن في: ${activeRoom.title}`;
        card.appendChild(st);
      }

      const actions = document.createElement('div');
      actions.className = 'user-card-actions';

      const followBtn = document.createElement('button');
      followBtn.type = 'button';
      followBtn.className = `btn btn-xs ${u.isFollowing ? 'btn-subtle' : 'btn-primary'}`;
      followBtn.textContent = u.isFollowing ? 'متابَع ✓' : 'متابعة';
      followBtn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/users/${encodeURIComponent(u.id)}/follow`, { method: 'POST' });
          u.isFollowing = res.following;
          u.followersCount += res.following ? 1 : -1;
          renderUsers();
          refreshMe();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      actions.appendChild(followBtn);

      const personalBtn = document.createElement('button');
      personalBtn.type = 'button';
      personalBtn.className = 'btn btn-subtle btn-xs';
      personalBtn.textContent = 'غرفته الشخصية';
      personalBtn.addEventListener('click', () => {
        const targetRoom = state.rooms.find((r) => r.id === u.personalRoomId) || { id: u.personalRoomId };
        attemptJoinRoom(targetRoom);
      });
      actions.appendChild(personalBtn);

      if (activeRoom && activeRoom.id !== u.personalRoomId) {
        const joinHere = document.createElement('button');
        joinHere.type = 'button';
        joinHere.className = 'btn btn-primary btn-xs';
        joinHere.textContent = 'انضم له';
        joinHere.addEventListener('click', () => attemptJoinRoom(activeRoom));
        actions.appendChild(joinHere);
      }

      card.appendChild(actions);
      el.usersGrid.appendChild(card);
    }
  }

  function buildPeerTile(p) {
    const isSelf = p.socketId === state.selfSocketId;
    const amHost = state.activeRoom && state.user && state.activeRoom.ownerId === state.user.id;
    const tile = document.createElement('div');
    tile.className = `peer-tile ${p.speaking && !p.muted && p.role !== 'listener' ? 'is-speaking' : ''}`;

    if (p.role === 'host') {
      const badge = document.createElement('span');
      badge.className = 'peer-role-badge';
      badge.textContent = 'المضيف';
      tile.appendChild(badge);
    }

    if (p.handRaised) {
      const hand = document.createElement('span');
      hand.className = 'peer-hand-badge';
      hand.textContent = '✋';
      hand.title = 'يرفع يده لطلب التحدث';
      tile.appendChild(hand);
    }

    const avShell = document.createElement('div');
    avShell.className = 'peer-avatar-shell';
    const ring = document.createElement('div');
    ring.className = 'peer-ring';
    const av = document.createElement('div');
    av.className = 'peer-avatar';
    av.style.background = p.color;
    av.textContent = getInitial(p.name);
    avShell.append(ring, av);

    const info = document.createElement('div');
    info.className = 'peer-name-row';
    const nameEl = document.createElement('span');
    nameEl.className = 'peer-name';
    nameEl.textContent = isSelf ? `${p.name} (أنت)` : p.name;

    const status = document.createElement('span');
    if (p.deafened) {
      status.className = 'peer-status is-muted-text';
      status.textContent = 'السماعات مكتومة';
    } else if (p.role === 'listener') {
      status.className = 'peer-status';
      status.textContent = p.handRaised ? 'يطلب المايك ✋' : 'مستمع';
    } else if (p.muted) {
      status.className = 'peer-status is-muted-text';
      status.textContent = 'مكتوم';
    } else if (p.speaking) {
      status.className = 'peer-status is-speaking-text';
      status.textContent = 'يتحدث الآن';
    } else {
      status.className = 'peer-status';
      status.textContent = 'متصل';
    }
    info.append(nameEl, status);
    tile.append(avShell, info);

    if (amHost && !isSelf) {
      const mod = document.createElement('div');
      mod.className = 'mod-controls';
      if (p.role === 'listener') {
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'mod-btn';
        up.textContent = 'منح مايك';
        up.addEventListener('click', () => state.socket.emit('mod:promote', { targetSocketId: p.socketId }));
        mod.appendChild(up);
      } else {
        const mute = document.createElement('button');
        mute.type = 'button';
        mute.className = 'mod-btn';
        mute.textContent = 'كتم';
        mute.addEventListener('click', () => state.socket.emit('mod:mute', { targetSocketId: p.socketId }));
        mod.appendChild(mute);

        if (state.activeRoom.micMode === 'stage') {
          const down = document.createElement('button');
          down.type = 'button';
          down.className = 'mod-btn';
          down.textContent = 'إنزال';
          down.addEventListener('click', () => state.socket.emit('mod:demote', { targetSocketId: p.socketId }));
          mod.appendChild(down);
        }
      }
      const kick = document.createElement('button');
      kick.type = 'button';
      kick.className = 'mod-btn is-danger';
      kick.textContent = 'إخراج';
      kick.addEventListener('click', () => state.socket.emit('mod:kick', { targetSocketId: p.socketId }));
      mod.appendChild(kick);
      tile.appendChild(mod);
    }

    return tile;
  }

  function renderParticipants() {
    const list = Array.from(state.peers.values()).sort((a, b) => {
      if (a.role === 'host' && b.role !== 'host') return -1;
      if (b.role === 'host' && a.role !== 'host') return 1;
      if (a.socketId === state.selfSocketId) return -1;
      if (b.socketId === state.selfSocketId) return 1;
      if (a.handRaised !== b.handRaised) return a.handRaised ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });

    el.roomMemberCountLabel.textContent =
      list.length === 1 ? 'مشارك واحد' : list.length === 2 ? 'مشاركان' : `${list.length} مشاركين`;

    const speakers = list.filter((p) => p.role !== 'listener');
    const listeners = list.filter((p) => p.role === 'listener');

    el.speakersGrid.innerHTML = '';
    speakers.forEach((p) => el.speakersGrid.appendChild(buildPeerTile(p)));

    el.listenersGrid.innerHTML = '';
    listeners.forEach((p) => el.listenersGrid.appendChild(buildPeerTile(p)));
    el.listenersSection.classList.toggle('hidden', listeners.length === 0);
  }

  function appendChatMessage(msg) {
    if (msg.type === 'system') {
      const node = document.createElement('div');
      node.className = 'msg-system';
      node.textContent = msg.text;
      el.chatMessages.appendChild(node);
      el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
      return;
    }

    const isSelf = state.user && msg.senderId === state.user.id;
    const bubble = document.createElement('div');
    bubble.className = `msg-bubble ${isSelf ? 'is-self' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const sender = document.createElement('span');
    sender.className = 'msg-sender';
    sender.style.color = isSelf ? '#6ee7b7' : msg.senderColor || '#9aa7b8';
    sender.textContent = isSelf ? 'أنت' : msg.senderName;
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = formatTime(msg.createdAt);
    meta.append(sender, time);
    bubble.appendChild(meta);

    if (msg.type === 'voice') {
      const player = document.createElement('div');
      player.className = 'voice-note-player';
      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'voice-play-btn';
      playBtn.textContent = '▶';
      const track = document.createElement('div');
      track.className = 'voice-progress';
      const fill = document.createElement('div');
      fill.className = 'voice-progress-bar';
      track.appendChild(fill);
      const dur = document.createElement('span');
      dur.className = 'voice-dur';
      dur.dir = 'ltr';
      dur.textContent = formatDuration(msg.durationSec || 0);

      const audioEl = new Audio(`data:${msg.mimeType};base64,${msg.audio}`);
      if (state.audioPrefs.outputId && typeof audioEl.setSinkId === 'function') {
        audioEl.setSinkId(state.audioPrefs.outputId).catch(() => {});
      }
      audioEl.addEventListener('timeupdate', () => {
        if (audioEl.duration && Number.isFinite(audioEl.duration)) {
          fill.style.width = `${(audioEl.currentTime / audioEl.duration) * 100}%`;
          dur.textContent = formatDuration(audioEl.currentTime);
        }
      });
      audioEl.addEventListener('ended', () => {
        playBtn.textContent = '▶';
        fill.style.width = '0%';
        dur.textContent = formatDuration(msg.durationSec || 0);
      });
      playBtn.addEventListener('click', () => {
        if (state.activeAudioEl && state.activeAudioEl !== audioEl) {
          state.activeAudioEl.pause();
          state.activeAudioEl.currentTime = 0;
          if (state.activePlayBtn) state.activePlayBtn.textContent = '▶';
        }
        if (audioEl.paused) {
          audioEl.play().catch(() => showToast('تعذّر تشغيل المقطع الصوتي.', 'error'));
          playBtn.textContent = '❚❚';
          state.activeAudioEl = audioEl;
          state.activePlayBtn = playBtn;
        } else {
          audioEl.pause();
          playBtn.textContent = '▶';
        }
      });
      player.append(playBtn, track, dur);
      bubble.appendChild(player);
    } else {
      const body = document.createElement('div');
      body.className = 'msg-text';
      body.textContent = msg.text;
      bubble.appendChild(body);
    }

    el.chatMessages.appendChild(bubble);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    if (window.innerWidth <= 920 && !el.chatPanel.classList.contains('is-open')) {
      el.unreadBadge.classList.remove('hidden');
    }
  }

  function showReactionBurst(emoji) {
    const item = document.createElement('span');
    item.className = 'floating-reaction';
    item.textContent = emoji;
    item.style.left = `${16 + Math.random() * 68}%`;
    el.reactionOverlay.appendChild(item);
    setTimeout(() => item.remove(), 2250);
  }

  function updateDockControls() {
    const isListener = state.selfRole === 'listener';
    const effectiveMuted = isListener || state.muted || state.deafened || (state.pttEnabled && !state.pttActive);

    el.muteBtn.disabled = isListener;
    el.pttBtn.disabled = isListener;
    el.muteBtn.classList.toggle('is-muted', effectiveMuted);
    el.deafenBtn.classList.toggle('is-muted', state.deafened);
    el.pttBtn.classList.toggle('is-active', state.pttEnabled && !isListener);
    el.handBtn.classList.toggle('is-hand', state.handRaised);
    el.handBtnLabel.textContent = isListener ? 'طلب المايك' : 'رفع اليد';

    if (state.localStream) {
      state.localStream.getAudioTracks().forEach((t) => {
        t.enabled = !effectiveMuted;
      });
    }
    state.remoteAudioEls.forEach((audioEl) => {
      audioEl.muted = state.deafened;
    });

    const selfPeer = state.peers.get(state.selfSocketId);
    if (selfPeer) {
      selfPeer.muted = effectiveMuted;
      selfPeer.deafened = state.deafened;
      selfPeer.handRaised = state.handRaised;
      selfPeer.role = state.selfRole;
      if (effectiveMuted) selfPeer.speaking = false;
      renderParticipants();
    }

    if (state.activeRoom && state.socket) {
      state.socket.emit('peer:state', {
        muted: effectiveMuted,
        deafened: state.deafened,
        handRaised: state.handRaised,
        speaking: effectiveMuted ? false : state.speaking,
      });
    }
  }

  async function acquireMicrophone() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم التقاط الصوت.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: getAudioConstraints() });
    state.localStream = stream;
    el.micNoticeBanner.classList.add('hidden');
    window.SadaAudio.startSpeakingMonitor(
      stream,
      el.selfMeterCanvas,
      () => state.selfRole === 'listener' || state.muted || state.deafened || (state.pttEnabled && !state.pttActive),
      (isSpeaking) => {
        state.speaking = isSpeaking;
        const selfPeer = state.peers.get(state.selfSocketId);
        if (selfPeer) {
          selfPeer.speaking = isSpeaking;
          renderParticipants();
        }
        if (state.socket && state.activeRoom) {
          state.socket.emit('peer:state', { speaking: isSpeaking });
        }
      }
    );
    await populateDevices();
    return stream;
  }

  function closePeerConnection(socketId) {
    const pc = state.peerConnections.get(socketId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.close();
      state.peerConnections.delete(socketId);
    }
    const audioEl = state.remoteAudioEls.get(socketId);
    if (audioEl) {
      audioEl.srcObject = null;
      audioEl.remove();
      state.remoteAudioEls.delete(socketId);
    }
  }

  function createPeerConnection(socketId, shouldOffer) {
    closePeerConnection(socketId);
    const pc = new RTCPeerConnection({ iceServers: state.iceServers });
    state.peerConnections.set(socketId, pc);

    if (state.localStream) {
      state.localStream.getTracks().forEach((track) => pc.addTrack(track, state.localStream));
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate && state.socket) {
        state.socket.emit('signal', { to: socketId, data: { type: 'candidate', candidate: ev.candidate } });
      }
    };

    pc.ontrack = (ev) => {
      const [remoteStream] = ev.streams;
      if (!remoteStream) return;
      let audioEl = state.remoteAudioEls.get(socketId);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        audioEl.muted = state.deafened;
        el.remoteAudioContainer.appendChild(audioEl);
        state.remoteAudioEls.set(socketId, audioEl);
      }
      audioEl.srcObject = remoteStream;
      if (state.audioPrefs.outputId && typeof audioEl.setSinkId === 'function') {
        audioEl.setSinkId(state.audioPrefs.outputId).catch(() => {});
      }
      audioEl.play().catch(() => {});
    };

    if (shouldOffer) {
      pc.createOffer({ offerToReceiveAudio: true })
        .then((offer) => pc.setLocalDescription(offer))
        .then(() => {
          state.socket.emit('signal', { to: socketId, data: { type: 'offer', sdp: pc.localDescription } });
        })
        .catch(() => {});
    }
    return pc;
  }

  async function handleSignal({ from, data }) {
    if (!state.activeRoom || !from || !data) return;
    let pc = state.peerConnections.get(from);
    if (!pc) pc = createPeerConnection(from, false);
    try {
      if (data.type === 'offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        state.socket.emit('signal', { to: from, data: { type: 'answer', sdp: pc.localDescription } });
      } else if (data.type === 'answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      } else if (data.type === 'candidate' && data.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      }
    } catch (_e) {}
  }

  function attemptJoinRoom(room) {
    const isMine = state.user && room.ownerId === state.user.id;
    if (room.isPrivate && !isMine) {
      state.pendingPrivateRoomId = room.id;
      el.joinRoomPassword.value = '';
      openModal('roomPassModal');
      return;
    }
    joinRoom(room.id, '');
  }

  async function joinRoom(roomId, password = '') {
    if (!state.connected) {
      showToast('لم يتم الاتصال بالخادم بعد. انتظر قليلاً.', 'error');
      return;
    }

    stopLobbyMicTest();

    let micAvailable = true;
    try {
      await acquireMicrophone();
    } catch (_e) {
      micAvailable = false;
      state.muted = true;
    }

    state.socket.emit(
      'room:join',
      { roomId, password, muted: state.muted, deafened: state.deafened },
      (res) => {
        if (!res || !res.ok) {
          if (state.localStream) {
            state.localStream.getTracks().forEach((t) => t.stop());
            state.localStream = null;
          }
          window.SadaAudio.stopSpeakingMonitor();
          if (res && res.code === 'PASSWORD_REQUIRED') {
            state.pendingPrivateRoomId = roomId;
            el.joinRoomPassword.value = '';
            openModal('roomPassModal');
          }
          showToast((res && res.error) || 'تعذّر الدخول إلى الغرفة.', 'error');
          return;
        }

        closeModal('roomPassModal');
        state.activeRoom = res.room;
        state.selfSocketId = res.self.socketId;
        state.selfRole = res.self.role;
        state.muted = res.self.muted;
        state.handRaised = false;
        state.pttActive = false;

        state.peers.clear();
        state.peers.set(res.self.socketId, res.self);
        res.peers.forEach((p) => state.peers.set(p.socketId, p));

        updateActiveRoomHeader(res.room);
        el.chatMessages.innerHTML = '';
        (res.messages || []).forEach(appendChatMessage);
        el.unreadBadge.classList.add('hidden');

        el.micNoticeBanner.classList.toggle('hidden', micAvailable);
        if (!micAvailable) {
          el.micNoticeText.textContent = 'تم الدخول بوضع الاستماع فقط — اسمح بالوصول للميكروفون للتحدث.';
        }

        el.lobbyView.classList.add('hidden');
        el.roomView.classList.remove('hidden');

        history.replaceState(null, '', `/?room=${encodeURIComponent(res.room.id)}`);
        state.callStartedAt = Date.now();
        el.callTimer.textContent = '00:00';
        clearInterval(state.callTimerInterval);
        state.callTimerInterval = setInterval(() => {
          el.callTimer.textContent = formatDuration((Date.now() - state.callStartedAt) / 1000);
        }, 1000);

        updateDockControls();
        renderParticipants();
        window.SadaAudio.playChime('join');

        res.peers.forEach((peer) => createPeerConnection(peer.socketId, true));
      }
    );
  }

  function updateActiveRoomHeader(room) {
    el.activeRoomTitle.textContent = room.title;
    el.activeRoomCategory.textContent = room.isPersonal ? 'غرفة شخصية' : room.category;
    el.activeRoomTopic.textContent = room.topic;
    el.activeRoomLockBadge.classList.toggle('hidden', !room.isPrivate);
    el.activeRoomModeBadge.textContent = room.micMode === 'stage' ? 'منصة' : 'مايك مفتوح';
    const isMine = state.user && room.ownerId === state.user.id;
    el.roomSettingsBtn.classList.toggle('hidden', !isMine);
  }

  function leaveRoom() {
    if (!state.activeRoom) return;
    if (state.isRecordingNote) cancelVoiceRecording();

    state.socket?.emit('room:leave');
    window.SadaAudio.playChime('leave');
    window.SadaAudio.stopSpeakingMonitor();

    state.peerConnections.forEach((_pc, sid) => closePeerConnection(sid));
    state.peerConnections.clear();
    state.peers.clear();

    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
      state.localStream = null;
    }

    clearInterval(state.callTimerInterval);
    state.activeRoom = null;
    state.selfRole = 'speaker';
    state.muted = false;
    state.deafened = false;
    state.handRaised = false;
    state.speaking = false;
    el.chatPanel.classList.remove('is-open');
    el.roomView.classList.add('hidden');
    el.lobbyView.classList.remove('hidden');
    history.replaceState(null, '', '/');
  }

  function openRoomEditor(room) {
    state.editingRoomId = room.id;
    el.createRoomTitle.textContent = 'تعديل إعدادات الغرفة';
    el.newRoomTitle.value = room.title;
    el.newRoomTopic.value = room.topic || '';
    el.newRoomCategory.value = room.category === 'شخصي' ? 'اجتماعي' : room.category;
    el.newRoomMax.value = String(room.maxMembers || 12);
    el.newRoomMicMode.value = room.micMode || 'open';
    el.newRoomPrivate.checked = Boolean(room.isPrivate);
    el.newRoomPasswordWrap.classList.toggle('hidden', !room.isPrivate);
    el.newRoomPassword.value = '';
    el.newRoomPassword.placeholder = room.isPrivate ? 'اتركها فارغة للإبقاء على الحالية' : 'أدخل كلمة مرور (3 أحرف على الأقل)';
    el.deleteRoomBtn.classList.toggle('hidden', Boolean(room.isPersonal));
    el.saveRoomSubmitBtn.textContent = 'حفظ التعديلات';
    openModal('createRoomModal');
  }

  function openNewRoomModal() {
    state.editingRoomId = null;
    el.createRoomTitle.textContent = 'إنشاء غرفة صوتية جديدة';
    el.createRoomForm.reset();
    el.newRoomMax.value = '12';
    el.newRoomMicMode.value = 'open';
    el.newRoomPrivate.checked = false;
    el.newRoomPasswordWrap.classList.add('hidden');
    el.newRoomPassword.placeholder = 'أدخل كلمة مرور (3 أحرف على الأقل)';
    el.deleteRoomBtn.classList.add('hidden');
    el.saveRoomSubmitBtn.textContent = 'إنشاء والانضمام';
    openModal('createRoomModal');
  }

  async function replaceLocalAudioStream() {
    if (!state.activeRoom) return;
    try {
      const oldStream = state.localStream;
      const newStream = await acquireMicrophone();
      const newTrack = newStream.getAudioTracks()[0];
      const effectiveMuted =
        state.selfRole === 'listener' || state.muted || state.deafened || (state.pttEnabled && !state.pttActive);
      newTrack.enabled = !effectiveMuted;

      state.peerConnections.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
        if (sender) sender.replaceTrack(newTrack).catch(() => {});
        else pc.addTrack(newTrack, newStream);
      });
      if (oldStream) oldStream.getTracks().forEach((t) => t.stop());
      showToast('تم تحديث إعدادات الميكروفون.', 'success');
    } catch (_e) {
      showToast('تعذّر تحديث الميكروفون.', 'error');
    }
  }

  async function populateDevices() {
    try {
      const { inputs, outputs } = await window.SadaAudio.listDevices();
      el.micSelect.innerHTML = '<option value="">الميكروفون الافتراضي</option>';
      inputs.forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `ميكروفون ${i + 1}`;
        opt.selected = d.deviceId === state.audioPrefs.inputId;
        el.micSelect.appendChild(opt);
      });
      el.speakerSelect.innerHTML = '<option value="">السماعات الافتراضية</option>';
      outputs.forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `سماعة ${i + 1}`;
        opt.selected = d.deviceId === state.audioPrefs.outputId;
        el.speakerSelect.appendChild(opt);
      });
    } catch (_e) {}
  }

  async function toggleLobbyMicTest() {
    if (state.lobbyTestActive) {
      stopLobbyMicTest();
      return;
    }
    try {
      await window.SadaAudio.startMicTest(getAudioConstraints(), el.lobbyWaveCanvas, false);
      state.lobbyTestActive = true;
      el.lobbyMicMeter.classList.remove('hidden');
      el.quickMicTestBtn.textContent = 'إيقاف الاختبار';
    } catch (_e) {
      showToast('اسمح بصلاحية الميكروفون لاختبار الصوت.', 'error');
    }
  }

  function stopLobbyMicTest() {
    if (!state.lobbyTestActive) return;
    window.SadaAudio.stopMicTest();
    state.lobbyTestActive = false;
    el.lobbyMicMeter.classList.add('hidden');
    el.quickMicTestBtn.textContent = 'اختبار الميكروفون';
  }

  async function toggleSettingsLoopback() {
    if (state.settingsLoopbackActive) {
      stopSettingsLoopback();
      return;
    }
    try {
      await window.SadaAudio.startMicTest(getAudioConstraints(), el.settingsWaveCanvas, true);
      state.settingsLoopbackActive = true;
      el.toggleLoopbackBtn.textContent = 'إيقاف الاختبار';
    } catch (_e) {
      showToast('تعذّر تشغيل اختبار الميكروفون.', 'error');
    }
  }

  function stopSettingsLoopback() {
    window.SadaAudio.stopMicTest();
    state.settingsLoopbackActive = false;
    el.toggleLoopbackBtn.textContent = 'بدء الاختبار';
  }

  async function startVoiceRecording() {
    if (!state.activeRoom || state.isRecordingNote) return;
    try {
      await window.SadaAudio.startVoiceNoteRecording(state.localStream, getAudioConstraints());
      state.isRecordingNote = true;
      state.recStartedAt = Date.now();
      el.recordVoiceBtn.classList.add('is-recording');
      el.voiceRecBar.classList.remove('hidden');
      el.voiceRecTimer.textContent = '00:00';
      clearInterval(state.recTimerInterval);
      state.recTimerInterval = setInterval(() => {
        const elapsed = (Date.now() - state.recStartedAt) / 1000;
        el.voiceRecTimer.textContent = formatDuration(elapsed);
        if (elapsed >= 59) finishVoiceRecording();
      }, 250);
    } catch (err) {
      showToast(err.message || 'تعذّر بدء التسجيل.', 'error');
    }
  }

  async function cancelVoiceRecording() {
    clearInterval(state.recTimerInterval);
    await window.SadaAudio.stopVoiceNoteRecording(true);
    state.isRecordingNote = false;
    el.recordVoiceBtn.classList.remove('is-recording');
    el.voiceRecBar.classList.add('hidden');
  }

  async function finishVoiceRecording() {
    clearInterval(state.recTimerInterval);
    el.recordVoiceBtn.classList.remove('is-recording');
    el.voiceRecBar.classList.add('hidden');
    state.isRecordingNote = false;
    const result = await window.SadaAudio.stopVoiceNoteRecording(false);
    if (!result || !result.base64) return;
    state.socket.emit(
      'chat:voice',
      { audio: result.base64, mimeType: result.mimeType, durationSec: result.durationSec },
      (res) => {
        if (!res || !res.ok) showToast((res && res.error) || 'تعذّر إرسال الرسالة الصوتية.', 'error');
      }
    );
  }

  function disconnectSocket() {
    if (state.socket) {
      state.socket.disconnect();
      state.socket = null;
    }
    state.connected = false;
  }

  function connectSocket() {
    disconnectSocket();
    const socket = io({ auth: { token: state.token } });
    state.socket = socket;

    socket.on('connect', () => {
      state.connected = true;
      el.connectionStatus.textContent = 'متصل بالخادم';
      el.connectionStatus.className = 'status-text is-online';

      const roomParam = new URLSearchParams(window.location.search).get('room');
      if (roomParam && !state.activeRoom) {
        joinRoom(roomParam);
      }
    });

    socket.on('connect_error', (err) => {
      state.connected = false;
      el.connectionStatus.textContent = 'انقطع الاتصال…';
      el.connectionStatus.className = 'status-text is-offline';
      if (err && err.message === 'AUTH_REQUIRED') {
        localStorage.removeItem('sada_token');
        state.token = '';
        state.user = null;
        showAuthView();
      }
    });

    socket.on('disconnect', () => {
      state.connected = false;
      el.connectionStatus.textContent = 'جارٍ إعادة الاتصال…';
      el.connectionStatus.className = 'status-text is-offline';
    });

    socket.on('rooms:updated', (rooms) => {
      state.rooms = rooms;
      if (state.user) {
        const mine = rooms.find((r) => r.id === state.user.personalRoomId);
        if (mine) {
          state.personalRoom = mine;
          renderPersonalRoom();
        }
      }
      renderRooms();
    });

    socket.on('presence:updated', (summary) => {
      state.presence = summary || {};
      if (!$('tabPeople').classList.contains('hidden')) renderUsers();
    });

    socket.on('peer:joined', (peer) => {
      if (!state.activeRoom) return;
      state.peers.set(peer.socketId, peer);
      renderParticipants();
      window.SadaAudio.playChime('join');
    });

    socket.on('peer:left', ({ socketId }) => {
      closePeerConnection(socketId);
      state.peers.delete(socketId);
      renderParticipants();
      window.SadaAudio.playChime('leave');
    });

    socket.on('peer:updated', (peer) => {
      const prev = state.peers.get(peer.socketId);
      state.peers.set(peer.socketId, peer);
      if (peer.socketId === state.selfSocketId) {
        state.selfRole = peer.role;
        state.muted = peer.muted;
        updateDockControls();
      } else if (prev && !prev.handRaised && peer.handRaised) {
        window.SadaAudio.playChime('hand');
        showToast(`رفع ${peer.name} يده للتحدث ✋`);
      }
      renderParticipants();
    });

    socket.on('mod:force_mute', () => {
      state.muted = true;
      updateDockControls();
      showToast('تم كتم الميكروفون بواسطة المضيف.');
    });

    socket.on('mod:notice', ({ text }) => {
      showToast(text, 'success');
      updateDockControls();
    });

    socket.on('mod:kicked', () => {
      showToast('تم إخراجك من الغرفة بواسطة المضيف.', 'error');
      leaveRoom();
    });

    socket.on('room:settings_updated', (room) => {
      if (state.activeRoom && state.activeRoom.id === room.id) {
        state.activeRoom = room;
        updateActiveRoomHeader(room);
      }
    });

    socket.on('room:closed', ({ roomId, title }) => {
      if (state.activeRoom && state.activeRoom.id === roomId) {
        showToast(`تم إغلاق غرفة «${title}».`);
        leaveRoom();
      }
    });

    socket.on('signal', handleSignal);
    socket.on('chat:message', appendChatMessage);
    socket.on('room:reaction', ({ emoji }) => showReactionBurst(emoji));
  }

  async function refreshMe() {
    try {
      const data = await api('/api/auth/me');
      state.user = data.user;
      state.personalRoom = data.personalRoom;
      renderProfile();
      renderPersonalRoom();
      return true;
    } catch (_e) {
      return false;
    }
  }

  async function initSession() {
    try {
      const iceData = await fetch('/api/ice-servers').then((r) => r.json());
      if (Array.isArray(iceData.iceServers)) state.iceServers = iceData.iceServers;
    } catch (_e) {}

    const ok = await refreshMe();
    if (ok) {
      showMainShell();
      connectSocket();
    } else {
      showAuthView();
    }
  }

  function setupPWA() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isIos && !isStandalone) {
      el.iosInstallHint.classList.remove('hidden');
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      el.installAppBtn.classList.remove('hidden');
      el.authInstallBtn.classList.remove('hidden');
    });

    const triggerInstall = async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      el.installAppBtn.classList.add('hidden');
      el.authInstallBtn.classList.add('hidden');
    };
    el.installAppBtn.addEventListener('click', triggerInstall);
    el.authInstallBtn.addEventListener('click', triggerInstall);
  }

  function bindEvents() {
    // Auth Tabs
    document.querySelectorAll('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const mode = tab.dataset.authTab;
        document.querySelectorAll('.auth-tab').forEach((t) => t.classList.toggle('is-active', t === tab));
        el.loginForm.classList.toggle('hidden', mode !== 'login');
        el.registerForm.classList.toggle('hidden', mode !== 'register');
      });
    });

    document.querySelectorAll('#regSwatches .swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.regColor = btn.dataset.color;
        document.querySelectorAll('#regSwatches .swatch').forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });

    document.querySelectorAll('#editSwatches .swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editColor = btn.dataset.color;
        document.querySelectorAll('#editSwatches .swatch').forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });

    el.loginForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      el.loginError.classList.add('hidden');
      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            username: el.loginUsername.value.trim(),
            password: el.loginPassword.value,
          }),
        });
        state.token = data.token;
        localStorage.setItem('sada_token', data.token);
        state.user = data.user;
        state.personalRoom = data.personalRoom;
        showMainShell();
        connectSocket();
      } catch (err) {
        el.loginError.textContent = err.message;
        el.loginError.classList.remove('hidden');
      }
    });

    el.registerForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      el.regError.classList.add('hidden');
      try {
        const data = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            displayName: el.regDisplayName.value.trim(),
            username: el.regUsername.value.trim(),
            password: el.regPassword.value,
            color: state.regColor,
          }),
        });
        state.token = data.token;
        localStorage.setItem('sada_token', data.token);
        state.user = data.user;
        state.personalRoom = data.personalRoom;
        showMainShell();
        connectSocket();
        showToast('أهلاً بك! تم إنشاء حسابك وغرفتك الشخصية بنجاح.', 'success');
      } catch (err) {
        el.regError.textContent = err.message;
        el.regError.classList.remove('hidden');
      }
    });

    el.logoutBtn.addEventListener('click', async () => {
      leaveRoom();
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      disconnectSocket();
      localStorage.removeItem('sada_token');
      state.token = '';
      state.user = null;
      showAuthView();
    });

    // Hub Navigation
    document.querySelectorAll('.hub-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.hubTab;
        document.querySelectorAll('.hub-tab').forEach((t) => t.classList.toggle('is-active', t === tab));
        $('tabRooms').classList.toggle('hidden', target !== 'rooms');
        $('tabPeople').classList.toggle('hidden', target !== 'people');
        $('tabProfile').classList.toggle('hidden', target !== 'profile');
        if (target === 'people') loadUsers();
        if (target === 'profile') refreshMe();
      });
    });

    el.enterMyRoomBtn.addEventListener('click', () => {
      if (state.user) joinRoom(state.user.personalRoomId);
    });

    el.copyMyRoomLinkBtn.addEventListener('click', async () => {
      if (!state.user) return;
      const url = `${window.location.origin}/@${encodeURIComponent(state.user.username)}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('تم نسخ رابط غرفتك الشخصية!', 'success');
      } catch (_e) {
        showToast(url);
      }
    });

    el.profileEditForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const data = await api('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({
            displayName: el.editDisplayName.value.trim(),
            bio: el.editBio.value.trim(),
            color: state.editColor,
          }),
        });
        state.user = data.user;
        state.personalRoom = data.personalRoom;
        renderProfile();
        renderPersonalRoom();
        showToast('تم حفظ تعديلات حسابك.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Search & Filters
    el.roomSearchInput.addEventListener('input', () => {
      state.searchQuery = el.roomSearchInput.value.trim();
      renderRooms();
    });

    el.userSearchInput.addEventListener('input', () => {
      state.userSearchQuery = el.userSearchInput.value.trim();
      loadUsers();
    });

    document.querySelectorAll('#categoryFilterRow .tab-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.selectedCategory = chip.dataset.category;
        document.querySelectorAll('#categoryFilterRow .tab-chip').forEach((c) => c.classList.toggle('is-active', c === chip));
        renderRooms();
      });
    });

    // Modals & Room CRUD
    el.openCreateRoomBtn.addEventListener('click', openNewRoomModal);
    el.emptyCreateBtn.addEventListener('click', openNewRoomModal);
    el.roomSettingsBtn.addEventListener('click', () => {
      if (state.activeRoom) openRoomEditor(state.activeRoom);
    });
    el.newRoomPrivate.addEventListener('change', () => {
      el.newRoomPasswordWrap.classList.toggle('hidden', !el.newRoomPrivate.checked);
    });

    el.createRoomForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const payload = {
        title: el.newRoomTitle.value.trim(),
        topic: el.newRoomTopic.value.trim(),
        category: el.newRoomCategory.value,
        maxMembers: Number(el.newRoomMax.value) || 12,
        micMode: el.newRoomMicMode.value,
        isPrivate: el.newRoomPrivate.checked,
        password: el.newRoomPassword.value.trim(),
      };
      try {
        if (state.editingRoomId) {
          const data = await api(`/api/rooms/${encodeURIComponent(state.editingRoomId)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
          closeModal('createRoomModal');
          showToast('تم تحديث إعدادات الغرفة.', 'success');
          if (state.activeRoom && state.activeRoom.id === data.room.id) {
            state.activeRoom = data.room;
            updateActiveRoomHeader(data.room);
          }
        } else {
          const data = await api('/api/rooms', { method: 'POST', body: JSON.stringify(payload) });
          closeModal('createRoomModal');
          joinRoom(data.room.id, payload.password);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.deleteRoomBtn.addEventListener('click', async () => {
      if (!state.editingRoomId) return;
      try {
        await api(`/api/rooms/${encodeURIComponent(state.editingRoomId)}`, { method: 'DELETE' });
        closeModal('createRoomModal');
        showToast('تم حذف الغرفة.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.roomPassForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!state.pendingPrivateRoomId) return;
      joinRoom(state.pendingPrivateRoomId, el.joinRoomPassword.value);
    });

    el.openAudioSettingsBtn.addEventListener('click', () => {
      populateDevices();
      openModal('audioSettingsModal');
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (ev) => { if (ev.target === bd) closeModal(bd.id); });
    });

    // Audio prefs
    el.optNoise.checked = state.audioPrefs.noiseSuppression;
    el.optEcho.checked = state.audioPrefs.echoCancellation;
    el.optGain.checked = state.audioPrefs.autoGainControl;
    el.optChimes.checked = state.audioPrefs.chimes;
    window.SadaAudio.chimesEnabled = state.audioPrefs.chimes;

    el.micSelect.addEventListener('change', () => {
      state.audioPrefs.inputId = el.micSelect.value;
      saveAudioPrefs();
      replaceLocalAudioStream();
    });
    el.speakerSelect.addEventListener('change', () => {
      state.audioPrefs.outputId = el.speakerSelect.value;
      saveAudioPrefs();
      state.remoteAudioEls.forEach((a) => {
        if (typeof a.setSinkId === 'function') a.setSinkId(state.audioPrefs.outputId).catch(() => {});
      });
    });
    [el.optNoise, el.optEcho, el.optGain].forEach((chk) => {
      chk.addEventListener('change', () => {
        state.audioPrefs.noiseSuppression = el.optNoise.checked;
        state.audioPrefs.echoCancellation = el.optEcho.checked;
        state.audioPrefs.autoGainControl = el.optGain.checked;
        saveAudioPrefs();
        replaceLocalAudioStream();
      });
    });
    el.optChimes.addEventListener('change', () => {
      state.audioPrefs.chimes = el.optChimes.checked;
      saveAudioPrefs();
    });

    el.quickMicTestBtn.addEventListener('click', toggleLobbyMicTest);
    el.toggleLoopbackBtn.addEventListener('click', toggleSettingsLoopback);

    // Room Dock Controls
    el.muteBtn.addEventListener('click', () => {
      if (state.selfRole === 'listener') return;
      if (state.deafened) state.deafened = false;
      state.muted = !state.muted;
      updateDockControls();
    });
    el.deafenBtn.addEventListener('click', () => {
      state.deafened = !state.deafened;
      updateDockControls();
    });
    el.pttBtn.addEventListener('click', () => {
      if (state.selfRole === 'listener') return;
      state.pttEnabled = !state.pttEnabled;
      state.pttActive = false;
      updateDockControls();
      showToast(state.pttEnabled ? 'وضع اضغط للتحدث مُفعّل — اضغط Space مطولاً للتحدث.' : 'تم إيقاف وضع اضغط للتحدث.');
    });
    el.handBtn.addEventListener('click', () => {
      state.handRaised = !state.handRaised;
      updateDockControls();
    });

    el.reactionBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      el.reactionMenu.classList.toggle('hidden');
    });
    el.reactionMenu.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.socket.emit('room:reaction', { emoji: btn.dataset.emoji });
        el.reactionMenu.classList.add('hidden');
      });
    });
    document.addEventListener('click', () => el.reactionMenu.classList.add('hidden'));

    el.leaveRoomBtn.addEventListener('click', leaveRoom);

    el.copyInviteBtn.addEventListener('click', async () => {
      if (!state.activeRoom) return;
      const url = state.activeRoom.isPersonal && state.activeRoom.ownerUsername
        ? `${window.location.origin}/@${encodeURIComponent(state.activeRoom.ownerUsername)}`
        : `${window.location.origin}/?room=${encodeURIComponent(state.activeRoom.id)}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('تم نسخ رابط الدعوة إلى الحافظة.', 'success');
      } catch (_e) {
        showToast(url);
      }
    });

    el.retryMicBtn.addEventListener('click', async () => {
      try {
        await acquireMicrophone();
        if (state.selfRole !== 'listener') state.muted = false;
        updateDockControls();
        state.peerConnections.forEach((pc) => {
          state.localStream.getTracks().forEach((track) => {
            const existing = pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
            if (existing) existing.replaceTrack(track).catch(() => {});
            else pc.addTrack(track, state.localStream);
          });
        });
        showToast('تم تفعيل الميكروفون بنجاح.', 'success');
      } catch (_e) {
        showToast('تعذّر الوصول للميكروفون.', 'error');
      }
    });

    el.toggleChatMobileBtn.addEventListener('click', () => {
      el.chatPanel.classList.add('is-open');
      el.unreadBadge.classList.add('hidden');
    });
    el.closeChatMobileBtn.addEventListener('click', () => el.chatPanel.classList.remove('is-open'));

    el.chatForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const text = el.chatInput.value.trim();
      if (!text || !state.activeRoom) return;
      state.socket.emit('chat:message', { text });
      el.chatInput.value = '';
    });

    el.recordVoiceBtn.addEventListener('click', () => {
      if (state.isRecordingNote) finishVoiceRecording();
      else startVoiceRecording();
    });
    el.cancelVoiceRecBtn.addEventListener('click', cancelVoiceRecording);
    el.sendVoiceRecBtn.addEventListener('click', finishVoiceRecording);

    window.addEventListener('keydown', (ev) => {
      if (!state.activeRoom) return;
      const tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.code === 'Space' && state.pttEnabled && state.selfRole !== 'listener') {
        ev.preventDefault();
        if (!state.pttActive) {
          state.pttActive = true;
          updateDockControls();
        }
      } else if (ev.key.toLowerCase() === 'm' && state.selfRole !== 'listener') {
        state.muted = !state.muted;
        updateDockControls();
      } else if (ev.key.toLowerCase() === 'h') {
        state.handRaised = !state.handRaised;
        updateDockControls();
      }
    });
    window.addEventListener('keyup', (ev) => {
      if (ev.code === 'Space' && state.pttEnabled && state.pttActive) {
        state.pttActive = false;
        updateDockControls();
      }
    });
  }

  setupPWA();
  bindEvents();
  initSession();
})();
