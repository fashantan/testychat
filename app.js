const firebaseConfig = {
  apiKey: "AIzaSyAJ1uRYlcl5npDD4DAIvHMMc_Xhyf7-R_Q",
  authDomain: "testy-chat.firebaseapp.com",
  projectId: "testy-chat",
  storageBucket: "testy-chat.firebasestorage.app",
  messagingSenderId: "653642185319",
  appId: "1:653642185319:web:f93b7b9d1c47cac8bab2c2",
  measurementId: "G-Z8ZET5SPPE"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();

// --- GLOBAL STATE ---
const ADMIN_EMAILS = ["fashantan18@gmail.com", "ffeisalahmad33@iskl.edu.my"];
let isMuted = false;
let currentUserData = null;
let usersCache = {};
let userServers = {};

let activeMode = 'server'; // 'server' | 'home'
let currentServerId = 'default';
let currentChannel = 'general';
let unsubscribeMessages = null;

let replyingTo = null; // { id, name, text }
let forwardingMessageData = null;
let reactingMessageId = null;
let currentFriendTab = 'online';
let friendsData = { friends: [], incoming: [], outgoing: [] };
let micThreshold = parseInt(localStorage.getItem('micThreshold') || '15', 10);

const googleProvider = new firebase.auth.GoogleAuthProvider();

// --- AUTH & EMAIL VERIFICATION ---
function toggleAuth(mode) {
    document.getElementById('login-box').style.display = mode === 'login' ? 'block' : 'none';
    document.getElementById('signup-box').style.display = mode === 'signup' ? 'block' : 'none';
    document.getElementById('verify-box').style.display = 'none';
}

function signInWithGoogle() {
    auth.signInWithPopup(googleProvider).catch(err => alert(err.message));
}

async function signUp() {
    const email = document.getElementById('signup-email').value.trim();
    const password = document.getElementById('signup-password').value;

    if (!email || !password) return alert("Please enter an email and password.");
    if (password.length < 6) return alert("Password must be at least 6 characters.");

    const emailPrefix = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '');

    try {
        const userCred = await auth.createUserWithEmailAndPassword(email, password);
        await db.collection('users').doc(userCred.user.uid).set({
            email: email,
            username: emailPrefix,
            displayName: emailPrefix,
            pfpUrl: "https://via.placeholder.com/150",
            role: ADMIN_EMAILS.includes(email) ? 'admin' : 'member',
            loginVerification: false,
            online: true
        });
        await userCred.user.sendEmailVerification();
    } catch (error) {
        alert(error.message);
    }
}

function signIn() {
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    if (!email || !password) return alert("Please enter your email and password.");
    auth.signInWithEmailAndPassword(email, password).catch(error => alert(error.message));
}

function signOut() {
    if (activeVoiceStream) leaveVoice();
    if (auth.currentUser) {
        sessionStorage.removeItem('2fa_verified_' + auth.currentUser.uid);
        db.collection('users').doc(auth.currentUser.uid).update({ online: false })
          .finally(() => auth.signOut());
    } else {
        auth.signOut();
    }
    closeSettings();
}

function showVerificationScreen(user, isLogin2FA = false) {
    document.getElementById('auth-container').style.display = 'flex';
    document.getElementById('app-container').style.display = 'none';
    document.getElementById('login-box').style.display = 'none';
    document.getElementById('signup-box').style.display = 'none';
    document.getElementById('verify-box').style.display = 'block';
    document.getElementById('verify-email-display').innerText = user.email;

    if (isLogin2FA) {
        document.getElementById('verify-title').innerText = "Login Verification Required";
        document.getElementById('verify-desc').innerHTML =
            `You enabled Login Verification in Settings. We sent a verification link to <strong>${escapeHtml(user.email)}</strong>. Click the link in your inbox, then press the button below.`;
        document.getElementById('fallback-2fa-box').style.display = 'block';
    } else {
        document.getElementById('verify-title').innerText = "Verify Your Email";
        document.getElementById('verify-desc').innerHTML =
            `We sent a verification link to <strong>${escapeHtml(user.email)}</strong>. Click the link in your inbox, then press the button below.`;
        document.getElementById('fallback-2fa-box').style.display = 'none';
    }
}

async function checkVerificationStatus() {
    const user = auth.currentUser;
    if (!user) return;
    await user.reload();

    if (auth.currentUser.emailVerified) {
        sessionStorage.setItem('2fa_verified_' + user.uid, 'true');
        initializeChatApp(auth.currentUser);
    } else {
        alert("Your email isn't verified yet. Please open the verification link sent to your inbox (check spam too) and try again.");
    }
}

async function resendVerificationEmail() {
    const user = auth.currentUser;
    if (!user) return;
    try {
        await user.sendEmailVerification();
        alert("Verification link resent to " + user.email + "!");
    } catch (err) {
        alert("Please wait a moment before resending: " + err.message);
    }
}

async function verifyLoginWithPassword() {
    const user = auth.currentUser;
    const pwd = document.getElementById('fallback-2fa-password').value;
    if (!user || !pwd) return alert("Enter your password.");
    try {
        const cred = firebase.auth.EmailAuthProvider.credential(user.email, pwd);
        await user.reauthenticateWithCredential(cred);
        sessionStorage.setItem('2fa_verified_' + user.uid, 'true');
        document.getElementById('fallback-2fa-password').value = '';
        initializeChatApp(user);
    } catch (err) {
        alert("Incorrect password: " + err.message);
    }
}

// Keepalive offline tracking on close
window.addEventListener('beforeunload', () => {
    if (activeVoiceStream && auth.currentUser) leaveVoice();
    if (auth.currentUser) {
        const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/users/${auth.currentUser.uid}?updateMask.fieldPaths=online`;
        const body = JSON.stringify({ fields: { online: { booleanValue: false } } });
        navigator.sendBeacon(url, body);
    }
});

// --- AUTH STATE LISTENER ---
auth.onAuthStateChanged(async (user) => {
    if (!user) {
        document.getElementById('auth-container').style.display = 'flex';
        document.getElementById('app-container').style.display = 'none';
        toggleAuth('login');
        currentUserData = null;
        return;
    }

    // Complete email-link 2FA if user arrived via link
    if (auth.isSignInWithEmailLink(window.location.href)) {
        sessionStorage.setItem('2fa_verified_' + user.uid, 'true');
        window.history.replaceState({}, document.title, window.location.pathname);
    }

    // 1. Check ban status
    const banCheck = await db.collection('banned').doc(user.email).get();
    if (banCheck.exists) {
        alert("You have been banned from this server.");
        auth.signOut();
        return;
    }

    // 2. Ensure user profile doc exists
    const userRef = db.collection('users').doc(user.uid);
    const userDoc = await userRef.get();
    let profileData;

    if (!userDoc.exists) {
        const emailPrefix = user.email.split('@')[0].toLowerCase();
        profileData = {
            email: user.email,
            username: emailPrefix,
            displayName: user.displayName || emailPrefix,
            pfpUrl: user.photoURL || "https://via.placeholder.com/150",
            role: ADMIN_EMAILS.includes(user.email) ? 'admin' : 'member',
            loginVerification: false,
            online: true
        };
        await userRef.set(profileData);
    } else {
        profileData = userDoc.data();
    }

    // 3. Enforce Email Verification for Email/Password accounts
    const isPasswordUser = user.providerData.some(p => p.providerId === 'password');
    if (isPasswordUser && !user.emailVerified) {
        showVerificationScreen(user, false);
        return;
    }

    // 4. Enforce Optional Login Verification (2FA) if enabled in Settings
    const alreadyVerifiedSession = sessionStorage.getItem('2fa_verified_' + user.uid) === 'true';
    if (isPasswordUser && profileData.loginVerification && !alreadyVerifiedSession) {
        showVerificationScreen(user, true);
        auth.sendSignInLinkToEmail(user.email, {
            url: window.location.href.split('?')[0],
            handleCodeInApp: true
        }).catch(() => {
            // Fallback to password confirmation if Email Link sign-in isn't enabled in Firebase Console
        });
        return;
    }

    initializeChatApp(user);
});

function initializeChatApp(user) {
    document.getElementById('auth-container').style.display = 'none';
    document.getElementById('app-container').style.display = 'flex';
    applySavedAppearance();

    db.collection('users').doc(user.uid).update({
        online: true,
        lastSeen: firebase.firestore.FieldValue.serverTimestamp()
    }).catch(() => {});

    // Live Global User Cache
    db.collection('users').onSnapshot(snapshot => {
        const hadCache = Object.keys(usersCache).length > 0;
        snapshot.forEach(doc => {
            usersCache[doc.id] = doc.data();
        });
        if (hadCache && currentChannel) {
            loadMessages();
        }
        renderDMList();
        renderFriendsDashboard();
        if (activeMode === 'server' && currentServerId !== 'default') {
            renderCustomServerMembers();
        }
    });

    // Live Current User Profile
    db.collection('users').doc(user.uid).onSnapshot(doc => {
        if (!doc.exists) return;
        currentUserData = doc.data();
        const name = resolveUserName(currentUserData, user.uid);
        const uname = currentUserData.username || (user.email ? user.email.split('@')[0] : 'user');
        document.getElementById('current-user-display').innerText = name;
        document.getElementById('current-user-tag').innerText = `@${uname}`;
        document.getElementById('footer-pfp').src = currentUserData.pfpUrl || 'https://via.placeholder.com/150';
    });

    // Mute listener
    db.collection('muted').doc(user.email).onSnapshot(doc => {
        isMuted = doc.exists;
    });

    // Custom Servers listener
    db.collection('servers').where('members', 'array-contains', user.uid).onSnapshot(snapshot => {
        userServers = {};
        snapshot.forEach(doc => {
            userServers[doc.id] = doc.data();
        });
        renderServerBar();
        if (activeMode === 'server' && currentServerId !== 'default' && userServers[currentServerId]) {
            renderServerSidebar(currentServerId);
        }
    });

    // Friends & Requests listeners
    setupFriendsListeners(user.uid);

    // DMs listener
    db.collection('users').doc(user.uid).collection('dms').onSnapshot(snapshot => {
        window.activeDMIds = snapshot.docs.map(d => d.id);
        renderDMList();
    });

    loadOnlineUsers();
    loadVoiceLounge();
    switchServer('default');
}

// --- HELPER: SAFE NAME RESOLUTION ---
function resolveUserName(data, uid = null) {
    const src = (uid && usersCache[uid]) ? usersCache[uid] : data;
    if (!src) return "Unknown User";
    let name = src.displayName || src.username;
    if (!name || name === "undefined" || name === "null") {
        if (src.email && typeof src.email === 'string') return src.email.split('@')[0];
        return "Unknown User";
    }
    return name;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.innerText = text;
    return div.innerHTML;
}

// --- SERVERS & NAVIGATION ---
function renderServerBar() {
    const container = document.getElementById('custom-servers-list');
    container.innerHTML = '';

    // Built-in Community Server (preserves all original channels & messages)
    const defaultActive = activeMode === 'server' && currentServerId === 'default';
    container.innerHTML += `
        <div class="server-pill-wrapper ${defaultActive ? 'active' : ''}">
            <div class="server-pill"></div>
            <div class="server-icon" onclick="switchServer('default')" title="Constellation Community">CC</div>
        </div>
    `;

    Object.entries(userServers).forEach(([id, srv]) => {
        const isActive = activeMode === 'server' && currentServerId === id;
        const badge = srv.icon || (srv.name ? srv.name.substring(0, 2).toUpperCase() : 'SV');
        const wrapper = document.createElement('div');
        wrapper.className = `server-pill-wrapper ${isActive ? 'active' : ''}`;
        wrapper.innerHTML = `
            <div class="server-pill"></div>
            <div class="server-icon" title="${escapeHtml(srv.name || 'Server')}">${escapeHtml(badge)}</div>
        `;
        wrapper.querySelector('.server-icon').onclick = () => switchServer(id);
        container.appendChild(wrapper);
    });
}

function openHome() {
    activeMode = 'home';
    currentServerId = null;

    document.getElementById('home-nav-wrapper').classList.add('active');
    renderServerBar();

    document.getElementById('sidebar-title').innerText = "Direct Messages";
    document.getElementById('invite-server-btn').style.display = 'none';
    document.getElementById('add-channel-btn').style.display = 'none';

    document.getElementById('server-channels-view').style.display = 'none';
    document.getElementById('home-sidebar-view').style.display = 'block';
    document.getElementById('members-sidebar').style.display = 'none';

    showFriendsView();
}

function showFriendsView() {
    if (unsubscribeMessages) unsubscribeMessages();
    currentChannel = null;

    document.getElementById('friends-nav-btn').classList.add('active');
    document.querySelectorAll('#dm-list .channel').forEach(el => el.classList.remove('active'));

    document.getElementById('chat-header-title').innerText = "👋 Friends";
    document.getElementById('chat-header-badge').style.display = 'none';
    document.getElementById('friends-view').style.display = 'flex';
    document.getElementById('messages').style.display = 'none';
    document.getElementById('chat-input-container').style.display = 'none';
    cancelReply();

    renderFriendsDashboard();
}

function switchServer(serverId) {
    activeMode = 'server';
    currentServerId = serverId;

    document.getElementById('home-nav-wrapper').classList.remove('active');
    renderServerBar();

    document.getElementById('server-channels-view').style.display = 'block';
    document.getElementById('home-sidebar-view').style.display = 'none';
    document.getElementById('members-sidebar').style.display = 'block';

    document.getElementById('friends-view').style.display = 'none';
    document.getElementById('messages').style.display = 'flex';
    document.getElementById('chat-input-container').style.display = 'flex';

    renderServerSidebar(serverId);

    const channels = serverId === 'default'
        ? ['general', 'gaming', 'memes']
        : (userServers[serverId]?.channels || ['general']);

    switchChannel(channels[0]);
}

function renderServerSidebar(serverId) {
    const channelList = document.getElementById('channel-list');
    channelList.innerHTML = '';

    if (serverId === 'default') {
        document.getElementById('sidebar-title').innerText = "Constellation Community";
        document.getElementById('invite-server-btn').style.display = 'none';
        document.getElementById('add-channel-btn').style.display = 'none';
        ['general', 'gaming', 'memes'].forEach(ch => {
            const div = document.createElement('div');
            div.className = `channel ${currentChannel === ch ? 'active' : ''}`;
            div.innerText = `# ${ch}`;
            div.onclick = () => switchChannel(ch);
            channelList.appendChild(div);
        });
        loadOnlineUsers();
    } else {
        const srv = userServers[serverId];
        if (!srv) return;
        document.getElementById('sidebar-title').innerText = srv.name;
        document.getElementById('invite-server-btn').style.display = 'inline-block';
        document.getElementById('add-channel-btn').style.display = srv.ownerId === auth.currentUser.uid ? 'inline-block' : 'none';

        (srv.channels || ['general']).forEach(ch => {
            const div = document.createElement('div');
            div.className = `channel ${currentChannel === ch ? 'active' : ''}`;
            div.innerText = `# ${ch}`;
            div.onclick = () => switchChannel(ch);
            channelList.appendChild(div);
        });
        renderCustomServerMembers();
    }
}

function openServerModal() { document.getElementById('server-modal').style.display = 'flex'; }
function closeServerModal() { document.getElementById('server-modal').style.display = 'none'; }

async function createServer() {
    const name = document.getElementById('new-server-name').value.trim();
    const icon = document.getElementById('new-server-icon').value.trim() || name.substring(0, 2).toUpperCase();
    if (!name) return alert("Enter a server name.");

    const docRef = await db.collection('servers').add({
        name: name,
        icon: icon,
        ownerId: auth.currentUser.uid,
        members: [auth.currentUser.uid],
        channels: ['general', 'voice-chat-text'],
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    document.getElementById('new-server-name').value = '';
    document.getElementById('new-server-icon').value = '';
    closeServerModal();
    setTimeout(() => switchServer(docRef.id), 300);
}

async function joinServer() {
    const id = document.getElementById('join-server-id').value.trim();
    if (!id) return alert("Paste a Server ID.");

    const doc = await db.collection('servers').doc(id).get();
    if (!doc.exists) return alert("Server not found. Check the Invite ID.");

    await db.collection('servers').doc(id).update({
        members: firebase.firestore.FieldValue.arrayUnion(auth.currentUser.uid)
    });

    document.getElementById('join-server-id').value = '';
    closeServerModal();
    setTimeout(() => switchServer(id), 300);
}

function copyServerInvite() {
    if (!currentServerId || currentServerId === 'default') return;
    navigator.clipboard.writeText(currentServerId);
    alert("Server Invite ID copied to clipboard:\n" + currentServerId);
}

function openChannelModal() { document.getElementById('channel-modal').style.display = 'flex'; }
function closeChannelModal() { document.getElementById('channel-modal').style.display = 'none'; }

async function createChannel() {
    const raw = document.getElementById('new-channel-name').value.trim().toLowerCase().replace(/\s+/g, '-');
    if (!raw || currentServerId === 'default') return;

    await db.collection('servers').doc(currentServerId).update({
        channels: firebase.firestore.FieldValue.arrayUnion(raw)
    });
    document.getElementById('new-channel-name').value = '';
    closeChannelModal();
    switchChannel(raw);
}

// --- CHANNELS & MESSAGES ---
function getMessagesCollectionRef(channelId = currentChannel, serverId = currentServerId) {
    if (!serverId || serverId === 'default' || channelId.startsWith('dm_')) {
        return db.collection('channels').doc(channelId).collection('messages');
    }
    return db.collection('servers').doc(serverId).collection('channels').doc(channelId).collection('messages');
}

function switchChannel(channelId, customHeader = null) {
    currentChannel = channelId;

    document.getElementById('friends-view').style.display = 'none';
    document.getElementById('messages').style.display = 'flex';
    document.getElementById('chat-input-container').style.display = 'flex';

    const headerText = customHeader || `# ${channelId}`;
    document.getElementById('chat-header-title').innerText = headerText;
    document.getElementById('message-input').placeholder = `Message ${headerText} (Type / for commands)`;

    document.querySelectorAll('.channel').forEach(el => {
        el.classList.toggle('active', el.innerText === headerText);
    });
    if (document.getElementById('friends-nav-btn')) {
        document.getElementById('friends-nav-btn').classList.remove('active');
    }

    if (unsubscribeMessages) unsubscribeMessages();
    loadMessages();
}

function loadMessages() {
    if (!currentChannel) return;
    if (unsubscribeMessages) unsubscribeMessages();

    const messagesRef = getMessagesCollectionRef();

    unsubscribeMessages = messagesRef.orderBy('timestamp').onSnapshot(snapshot => {
        const messagesDiv = document.getElementById('messages');
        messagesDiv.innerHTML = '';

        snapshot.forEach(doc => {
            const data = doc.data();
            const msgElement = document.createElement('div');

            if (data.isSystem) {
                msgElement.className = 'sys-message';
                msgElement.innerText = data.text;
            } else {
                msgElement.className = 'message';
                const time = data.timestamp ? data.timestamp.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
                const uid = data.senderId;
                const safeUid = uid || 'legacy';

                let name = usersCache[uid]?.displayName || data.displayName;
                if (!name || name === "undefined" || name === "null") {
                    if (data.sender && typeof data.sender === 'string') name = data.sender.split('@')[0];
                    else if (data.email && typeof data.email === 'string') name = data.email.split('@')[0];
                    else if (data.username) name = data.username;
                    else name = "Unknown User";
                }

                const pfp = usersCache[uid]?.pfpUrl || data.pfpUrl || "https://via.placeholder.com/150";
                const replyHtml = data.replyTo
                    ? `<div class="msg-reply-ref">↩ <strong>${escapeHtml(data.replyTo.name)}</strong>: ${escapeHtml(data.replyTo.text)}</div>`
                    : '';

                msgElement.innerHTML = `
                    <img src="${pfp}" class="msg-pfp" title="View Profile">
                    <div class="msg-content">
                        ${replyHtml}
                        <div class="msg-header">
                            <span class="msg-name" title="View Profile">${escapeHtml(name)}</span>
                            <span class="msg-time">${time}</span>
                        </div>
                        <div class="msg-text">${escapeHtml(data.text || '')}</div>
                    </div>
                    <div class="msg-actions" title="More Actions">
                        ⋮
                        <div class="msg-dropdown" id="dropdown-${doc.id}">
                            <div class="msg-dropdown-item" data-action="reply">↩ Reply</div>
                            <div class="msg-dropdown-item" data-action="forward">↪ Forward</div>
                            <div class="msg-dropdown-item" data-action="react">😀 More Reactions...</div>
                        </div>
                    </div>
                `;

                msgElement.querySelector('.msg-pfp').onclick = () => openProfile(safeUid);
                msgElement.querySelector('.msg-name').onclick = () => openProfile(safeUid);

                const actionsBtn = msgElement.querySelector('.msg-actions');
                actionsBtn.onclick = (e) => toggleMsgMenu(e, doc.id);

                msgElement.querySelector('[data-action="reply"]').onclick = (e) => {
                    e.stopPropagation();
                    closeAllDropdowns();
                    startReply(doc.id, name, data.text);
                };
                msgElement.querySelector('[data-action="forward"]').onclick = (e) => {
                    e.stopPropagation();
                    closeAllDropdowns();
                    openForwardModal(name, data.text);
                };
                msgElement.querySelector('[data-action="react"]').onclick = (e) => {
                    e.stopPropagation();
                    closeAllDropdowns();
                    openReactionModal(doc.id);
                };

                msgElement.ondblclick = () => {
                    const currentReaction = data.reaction || '';
                    messagesRef.doc(doc.id).update({ reaction: currentReaction ? '' : '❤️' });
                };

                if (data.reaction) {
                    const reactEl = document.createElement('span');
                    reactEl.className = 'msg-reaction-pill';
                    reactEl.innerText = data.reaction;
                    reactEl.onclick = () => messagesRef.doc(doc.id).update({ reaction: '' });
                    msgElement.querySelector('.msg-content').appendChild(reactEl);
                }
            }

            messagesDiv.appendChild(msgElement);
        });

        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    });
}

async function sendMessage() {
    if (isMuted) return alert("You are muted and cannot send messages.");
    if (!currentChannel) return;

    const input = document.getElementById('message-input');
    let text = input.value.trim();
    if (!text) return;

    document.getElementById('command-suggestions').style.display = 'none';

    const userEmail = auth.currentUser.email;
    const isAdmin = ADMIN_EMAILS.includes(userEmail);

    // Fun & Utility Commands
    if (text === '/shrug') text = '¯\\_(ツ)_/¯';
    if (text === '/tableflip') text = '(╯°□°)╯︵ ┻━┻';

    // Admin Moderation Commands
    if (text.startsWith('/') && isAdmin) {
        const parts = text.split(' ');
        const command = parts[0].toLowerCase();
        const targetEmail = parts[1];

        if (['/ban', '/mute', '/unmute', '/kick'].includes(command)) {
            if (!targetEmail) return alert("Please specify an email. Example: /kick user@email.com");
            if (command === '/ban') {
                await db.collection('banned').doc(targetEmail).set({ bannedBy: userEmail, time: new Date() });
                sendSystemMessage(`${targetEmail} was banned by Admin.`);
            } else if (command === '/mute') {
                await db.collection('muted').doc(targetEmail).set({ mutedBy: userEmail });
                sendSystemMessage(`${targetEmail} was muted by Admin.`);
            } else if (command === '/unmute') {
                await db.collection('muted').doc(targetEmail).delete();
                sendSystemMessage(`${targetEmail} was unmuted.`);
            } else if (command === '/kick') {
                sendSystemMessage(`${targetEmail} was kicked by Admin.`);
            }
            input.value = '';
            return;
        }
    }

    const payload = {
        text: text,
        senderId: auth.currentUser.uid,
        displayName: resolveUserName(currentUserData, auth.currentUser.uid),
        pfpUrl: currentUserData?.pfpUrl || 'https://via.placeholder.com/150',
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    };

    if (replyingTo) {
        payload.replyTo = { name: replyingTo.name, text: replyingTo.text.substring(0, 80) };
        cancelReply();
    }

    getMessagesCollectionRef().add(payload);
    input.value = '';
}

function sendSystemMessage(text) {
    getMessagesCollectionRef().add({
        text: text,
        sender: "SYSTEM",
        isSystem: true,
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
}

// --- COMMAND TYPING SUGGESTIONS ---
const COMMAND_LIST = [
    { cmd: '/shrug', desc: 'Append ¯\\_(ツ)_/¯ to chat', adminOnly: false },
    { cmd: '/tableflip', desc: 'Flip a table in chat', adminOnly: false },
    { cmd: '/kick', desc: '/kick <email> — Kick a member', adminOnly: true },
    { cmd: '/mute', desc: '/mute <email> — Mute a member', adminOnly: true },
    { cmd: '/unmute', desc: '/unmute <email> — Unmute a member', adminOnly: true },
    { cmd: '/ban', desc: '/ban <email> — Ban a member', adminOnly: true }
];

document.getElementById('message-input').addEventListener('input', (e) => {
    const val = e.target.value;
    const box = document.getElementById('command-suggestions');

    if (val.startsWith('/') && !val.includes(' ')) {
        const isAdmin = auth.currentUser && ADMIN_EMAILS.includes(auth.currentUser.email);
        const query = val.toLowerCase();
        const matches = COMMAND_LIST.filter(c => c.cmd.startsWith(query) && (!c.adminOnly || isAdmin));

        if (matches.length > 0) {
            box.style.display = 'block';
            box.innerHTML = matches.map(m => `
                <div class="cmd-item" onclick="selectCommand('${m.cmd}')">
                    <strong>${m.cmd}</strong>
                    <span>${m.desc}</span>
                </div>
            `).join('');
            return;
        }
    }
    box.style.display = 'none';
});

document.getElementById('message-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        sendMessage();
    }
});

function selectCommand(cmd) {
    const input = document.getElementById('message-input');
    input.value = cmd + ' ';
    document.getElementById('command-suggestions').style.display = 'none';
    input.focus();
}

// --- 3-DOT MENU, REPLIES, FORWARDING, REACTIONS ---
function toggleMsgMenu(event, msgId) {
    event.stopPropagation();
    document.querySelectorAll('.msg-dropdown.show').forEach(d => {
        if (d.id !== `dropdown-${msgId}`) d.classList.remove('show');
    });
    document.getElementById(`dropdown-${msgId}`).classList.toggle('show');
}

function closeAllDropdowns() {
    document.querySelectorAll('.msg-dropdown.show').forEach(d => d.classList.remove('show'));
}

window.addEventListener('click', (e) => {
    if (!e.target.closest('.msg-actions')) closeAllDropdowns();
});

function startReply(id, name, text) {
    replyingTo = { id, name, text };
    document.getElementById('reply-target-name').innerText = name;
    document.getElementById('reply-bar').style.display = 'flex';
    document.getElementById('message-input').focus();
}

function cancelReply() {
    replyingTo = null;
    document.getElementById('reply-bar').style.display = 'none';
}

function openForwardModal(senderName, text) {
    forwardingMessageData = { senderName, text };
    document.getElementById('forward-preview-text').innerText = `${senderName}: "${text}"`;

    const list = document.getElementById('forward-targets-list');
    list.innerHTML = '';

    ['general', 'gaming', 'memes'].forEach(ch => {
        const btn = document.createElement('button');
        btn.className = 'btn-secondary';
        btn.style.textAlign = 'left';
        btn.innerText = `# ${ch}`;
        btn.onclick = () => executeForward('default', ch);
        list.appendChild(btn);
    });

    (window.activeDMIds || []).forEach(targetUid => {
        const dmId = 'dm_' + getDMId(auth.currentUser.uid, targetUid);
        const name = resolveUserName(usersCache[targetUid], targetUid);
        const btn = document.createElement('button');
        btn.className = 'btn-secondary';
        btn.style.textAlign = 'left';
        btn.innerText = `👤 ${name}`;
        btn.onclick = () => executeForward('default', dmId);
        list.appendChild(btn);
    });

    document.getElementById('forward-modal').style.display = 'flex';
}

function closeForwardModal() { document.getElementById('forward-modal').style.display = 'none'; }

async function executeForward(serverId, targetChannelId) {
    if (!forwardingMessageData) return;
    await getMessagesCollectionRef(targetChannelId, serverId).add({
        text: `↪ Forwarded from ${forwardingMessageData.senderName}: "${forwardingMessageData.text}"`,
        senderId: auth.currentUser.uid,
        displayName: resolveUserName(currentUserData, auth.currentUser.uid),
        pfpUrl: currentUserData?.pfpUrl || 'https://via.placeholder.com/150',
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
    closeForwardModal();
}

function openReactionModal(msgId) {
    reactingMessageId = msgId;
    document.getElementById('reaction-modal').style.display = 'flex';
}
function closeReactionModal() { document.getElementById('reaction-modal').style.display = 'none'; }

async function applyReaction(emoji) {
    if (!reactingMessageId) return;
    await getMessagesCollectionRef().doc(reactingMessageId).update({ reaction: emoji });
    closeReactionModal();
}

// --- DIRECT MESSAGES & FRIENDS SYSTEM ---
function getDMId(uid1, uid2) {
    return uid1 < uid2 ? `${uid1}_${uid2}` : `${uid2}_${uid1}`;
}

async function startDM(targetUid) {
    if (!auth.currentUser || targetUid === auth.currentUser.uid) return;
    const myUid = auth.currentUser.uid;

    await db.collection('users').doc(myUid).collection('dms').doc(targetUid).set({ active: true });
    await db.collection('users').doc(targetUid).collection('dms').doc(myUid).set({ active: true });

    const dmId = 'dm_' + getDMId(myUid, targetUid);
    const targetName = resolveUserName(usersCache[targetUid], targetUid);

    closeProfile();
    openHome();
    switchChannel(dmId, `👤 ${targetName}`);
}

function renderDMList() {
    const dmList = document.getElementById('dm-list');
    if (!dmList || !auth.currentUser) return;
    dmList.innerHTML = '';

    (window.activeDMIds || []).forEach(targetUid => {
        const dmId = 'dm_' + getDMId(auth.currentUser.uid, targetUid);
        const u = usersCache[targetUid] || {};
        const name = resolveUserName(u, targetUid);
        const pfp = u.pfpUrl || 'https://via.placeholder.com/150';

        const tab = document.createElement('div');
        tab.className = `channel ${currentChannel === dmId ? 'active' : ''}`;
        tab.innerHTML = `
            <img src="${pfp}" style="width: 24px; height: 24px; border-radius: 50%; object-fit: cover;">
            <span>${escapeHtml(name)}</span>
        `;
        tab.onclick = () => switchChannel(dmId, `👤 ${name}`);
        dmList.appendChild(tab);
    });
}

function setupFriendsListeners(myUid) {
    db.collection('users').doc(myUid).collection('friends').onSnapshot(snap => {
        friendsData.friends = snap.docs.map(d => d.id);
        renderFriendsDashboard();
    });

    db.collection('users').doc(myUid).collection('friendRequests').onSnapshot(snap => {
        friendsData.incoming = snap.docs.map(d => d.id);
        const badge = document.getElementById('pending-badge');
        if (friendsData.incoming.length > 0) {
            badge.style.display = 'inline-block';
            badge.innerText = friendsData.incoming.length;
        } else {
            badge.style.display = 'none';
        }
        renderFriendsDashboard();
    });

    db.collection('users').doc(myUid).collection('outgoingRequests').onSnapshot(snap => {
        friendsData.outgoing = snap.docs.map(d => d.id);
        renderFriendsDashboard();
    });
}

function switchFriendTab(tab, btn) {
    currentFriendTab = tab;
    document.querySelectorAll('.friend-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    document.getElementById('add-friend-panel').style.display = tab === 'add' ? 'block' : 'none';
    document.getElementById('friends-list-container').style.display = tab === 'add' ? 'none' : 'flex';
    renderFriendsDashboard();
}

function renderFriendsDashboard() {
    const container = document.getElementById('friends-list-container');
    if (!container || currentFriendTab === 'add') return;
    container.innerHTML = '';

    if (currentFriendTab === 'pending') {
        if (friendsData.incoming.length === 0 && friendsData.outgoing.length === 0) {
            container.innerHTML = `<p style="color: #949ba4; font-size: 14px;">There are no pending friend requests.</p>`;
            return;
        }
        friendsData.incoming.forEach(uid => {
            const u = usersCache[uid] || {};
            const row = document.createElement('div');
            row.className = 'friend-row';
            row.innerHTML = `
                <div class="friend-row-left" onclick="openProfile('${uid}')">
                    <img src="${u.pfpUrl || 'https://via.placeholder.com/150'}">
                    <div>
                        <strong style="color:#f2f3f5;">${escapeHtml(resolveUserName(u, uid))}</strong>
                        <div style="font-size:12px; color:#b5bac1;">Incoming Friend Request</div>
                    </div>
                </div>
                <div class="friend-row-actions">
                    <button class="circle-action-btn" style="color:#23a559;" onclick="acceptFriendRequest('${uid}')" title="Accept">✓</button>
                    <button class="circle-action-btn" style="color:#da373c;" onclick="declineFriendRequest('${uid}')" title="Decline">✕</button>
                </div>
            `;
            container.appendChild(row);
        });
        friendsData.outgoing.forEach(uid => {
            const u = usersCache[uid] || {};
            const row = document.createElement('div');
            row.className = 'friend-row';
            row.innerHTML = `
                <div class="friend-row-left" onclick="openProfile('${uid}')">
                    <img src="${u.pfpUrl || 'https://via.placeholder.com/150'}">
                    <div>
                        <strong style="color:#f2f3f5;">${escapeHtml(resolveUserName(u, uid))}</strong>
                        <div style="font-size:12px; color:#b5bac1;">Outgoing Friend Request</div>
                    </div>
                </div>
            `;
            container.appendChild(row);
        });
        return;
    }

    const list = friendsData.friends.filter(uid => {
        if (currentFriendTab === 'online') return usersCache[uid]?.online === true;
        return true;
    });

    if (list.length === 0) {
        container.innerHTML = `<p style="color: #949ba4; font-size: 14px;">No friends to show here yet. Click "Add Friend" above!</p>`;
        return;
    }

    list.forEach(uid => {
        const u = usersCache[uid] || {};
        const row = document.createElement('div');
        row.className = 'friend-row';
        row.innerHTML = `
            <div class="friend-row-left" onclick="openProfile('${uid}')">
                <img src="${u.pfpUrl || 'https://via.placeholder.com/150'}">
                <div>
                    <strong style="color:#f2f3f5;">${escapeHtml(resolveUserName(u, uid))}</strong>
                    <div style="font-size:12px; color:${u.online ? '#23a559' : '#949ba4'};">${u.online ? 'Online' : 'Offline'}</div>
                </div>
            </div>
            <div class="friend-row-actions">
                <button class="circle-action-btn" onclick="startDM('${uid}')" title="Message">💬</button>
            </div>
        `;
        container.appendChild(row);
    });
}

async function sendFriendRequestFromInput() {
    const query = document.getElementById('friend-search-input').value.trim().toLowerCase().replace(/^@/, '');
    const feedback = document.getElementById('friend-request-feedback');
    if (!query) return;

    const targetEntry = Object.entries(usersCache).find(([uid, data]) => {
        if (uid === auth.currentUser.uid) return false;
        const uname = (data.username || '').toLowerCase();
        const email = (data.email || '').toLowerCase();
        const prefix = email.split('@')[0];
        return uname === query || email === query || prefix === query;
    });

    if (!targetEntry) {
        feedback.style.color = '#da373c';
        feedback.innerText = "Hm, didn't work. Double check that the username or email is correct.";
        return;
    }

    await sendFriendRequestByUid(targetEntry[0]);
    feedback.style.color = '#23a559';
    feedback.innerText = `Success! Friend request sent to ${resolveUserName(targetEntry[1], targetEntry[0])}.`;
    document.getElementById('friend-search-input').value = '';
}

async function sendFriendRequestByUid(targetUid) {
    if (!auth.currentUser || targetUid === auth.currentUser.uid) return;
    const myUid = auth.currentUser.uid;

    if (friendsData.friends.includes(targetUid)) return alert("You are already friends!");

    await db.collection('users').doc(targetUid).collection('friendRequests').doc(myUid).set({
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
    await db.collection('users').doc(myUid).collection('outgoingRequests').doc(targetUid).set({
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
    alert("Friend request sent!");
}

async function acceptFriendRequest(senderUid) {
    const myUid = auth.currentUser.uid;
    await db.collection('users').doc(myUid).collection('friends').doc(senderUid).set({ since: new Date() });
    await db.collection('users').doc(senderUid).collection('friends').doc(myUid).set({ since: new Date() });
    await declineFriendRequest(senderUid);
}

async function declineFriendRequest(senderUid) {
    const myUid = auth.currentUser.uid;
    await db.collection('users').doc(myUid).collection('friendRequests').doc(senderUid).delete();
    await db.collection('users').doc(senderUid).collection('outgoingRequests').doc(myUid).delete();
}

// --- ONLINE USERS SIDEBAR ---
function loadOnlineUsers() {
    db.collection('users').where('online', '==', true).onSnapshot(snapshot => {
        if (activeMode !== 'server' || currentServerId !== 'default') return;
        const usersList = document.getElementById('online-users-list');
        document.getElementById('members-header').innerText = `ONLINE — ${snapshot.size}`;
        usersList.innerHTML = '';

        snapshot.forEach(doc => {
            const data = doc.data();
            const userEl = document.createElement('div');
            userEl.className = 'online-user';
            userEl.onclick = () => openProfile(doc.id);

            const pfp = data.pfpUrl || 'https://via.placeholder.com/150';
            const name = resolveUserName(data, doc.id);

            userEl.innerHTML = `
                <div class="avatar-status-wrap">
                    <img src="${pfp}">
                    <div class="online-indicator"></div>
                </div>
                <span>${escapeHtml(name)}</span>
            `;
            usersList.appendChild(userEl);
        });
    });
}

function renderCustomServerMembers() {
    const srv = userServers[currentServerId];
    if (!srv) return;
    const usersList = document.getElementById('online-users-list');
    const members = srv.members || [];
    document.getElementById('members-header').innerText = `MEMBERS — ${members.length}`;
    usersList.innerHTML = '';

    members.forEach(uid => {
        const data = usersCache[uid] || {};
        const userEl = document.createElement('div');
        userEl.className = 'online-user';
        userEl.onclick = () => openProfile(uid);

        const pfp = data.pfpUrl || 'https://via.placeholder.com/150';
        const name = resolveUserName(data, uid);

        userEl.innerHTML = `
            <div class="avatar-status-wrap">
                <img src="${pfp}">
                <div class="online-indicator ${data.online ? '' : 'offline'}"></div>
            </div>
            <span>${escapeHtml(name)}</span>
        `;
        usersList.appendChild(userEl);
    });
}

// --- VOICE CHANNEL & SPEAKING OUTLINE ---
let audioContext = null;
let analyser = null;
let microphone = null;
let speechLoop = null;
let activeVoiceStream = null;

function loadVoiceLounge() {
    db.collection('voice_lounge').onSnapshot(snapshot => {
        const list = document.getElementById('voice-users-list');
        if (!list) return;
        list.innerHTML = '';

        snapshot.forEach(doc => {
            const data = doc.data();
            const div = document.createElement('div');
            div.className = 'voice-participant';
            div.innerHTML = `
                <img src="${data.pfpUrl || 'https://via.placeholder.com/150'}" id="vpfp-${doc.id}" class="voice-pfp">
                <span>${escapeHtml(data.displayName || 'User')}</span>
            `;
            list.appendChild(div);
        });
    });
}

function toggleVoice() {
    if (activeVoiceStream) leaveVoice();
    else joinVoice();
}

async function joinVoice() {
    try {
        activeVoiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        microphone = audioContext.createMediaStreamSource(activeVoiceStream);
        microphone.connect(analyser);

        await db.collection('voice_lounge').doc(auth.currentUser.uid).set({
            displayName: resolveUserName(currentUserData, auth.currentUser.uid),
            pfpUrl: currentUserData?.pfpUrl || 'https://via.placeholder.com/150'
        });

        const btn = document.getElementById('voice-btn');
        btn.innerText = "Disconnect Voice";
        btn.style.background = "#da373c";

        detectSpeaking();
    } catch (err) {
        alert("Microphone access is required to join Voice Channels.");
    }
}

function leaveVoice() {
    cancelAnimationFrame(speechLoop);
    if (audioContext) audioContext.close();
    if (activeVoiceStream) {
        activeVoiceStream.getTracks().forEach(track => track.stop());
        activeVoiceStream = null;
    }
    if (auth.currentUser) {
        db.collection('voice_lounge').doc(auth.currentUser.uid).delete();
    }
    const btn = document.getElementById('voice-btn');
    btn.innerText = "🎙️ Join Voice";
    btn.style.background = "#23a559";
}

function detectSpeaking() {
    if (!analyser) return;
    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(dataArray);

    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
    const averageVolume = sum / dataArray.length;

    const myPfp = document.getElementById(`vpfp-${auth.currentUser.uid}`);
    if (myPfp) {
        if (averageVolume > micThreshold) myPfp.classList.add('speaking');
        else myPfp.classList.remove('speaking');
    }
    speechLoop = requestAnimationFrame(detectSpeaking);
}

// --- PROFILES ---
let currentProfileUid = null;

async function openProfile(uid) {
    if (!uid || uid === 'legacy' || uid === 'undefined') {
        return alert("This is an older message with no profile attached.");
    }

    currentProfileUid = uid;
    const modal = document.getElementById('profile-modal');
    document.getElementById('profile-edit-section').style.display = 'none';
    document.getElementById('profile-bio-text').style.display = 'block';

    const doc = await db.collection('users').doc(uid).get();
    if (!doc.exists) return;
    const data = doc.data();

    const fallbackName = data.email ? data.email.split('@')[0] : "Unknown";
    const finalDisplayName = resolveUserName(data, uid);
    const finalUsername = data.username ? `@${data.username}` : `@${fallbackName}`;

    document.getElementById('profile-pfp').src = data.pfpUrl || 'https://via.placeholder.com/150';
    document.getElementById('profile-display-name').innerText = finalDisplayName;
    document.getElementById('profile-username').innerText = finalUsername;
    document.getElementById('profile-role-badge').innerText = (data.role || 'member').toUpperCase();
    document.getElementById('profile-bio-text').innerText = data.bio || "No bio yet.";

    document.getElementById('edit-display-name').value = data.displayName || '';
    document.getElementById('edit-pfp-url').value = data.pfpUrl || '';
    document.getElementById('edit-bio').value = data.bio || '';

    if (auth.currentUser && uid === auth.currentUser.uid) {
        document.getElementById('edit-profile-btn').style.display = 'block';
        document.getElementById('dm-btn').style.display = 'none';
        document.getElementById('add-friend-btn').style.display = 'none';
    } else {
        document.getElementById('edit-profile-btn').style.display = 'none';
        document.getElementById('dm-btn').style.display = 'block';
        const friendBtn = document.getElementById('add-friend-btn');
        friendBtn.style.display = 'block';
        if (friendsData.friends.includes(uid)) {
            friendBtn.innerText = "Friends ✓";
            friendBtn.disabled = true;
        } else if (friendsData.outgoing.includes(uid)) {
            friendBtn.innerText = "Request Sent";
            friendBtn.disabled = true;
        } else {
            friendBtn.innerText = "Add Friend";
            friendBtn.disabled = false;
        }
    }

    modal.style.display = 'flex';
}

function closeProfile() { document.getElementById('profile-modal').style.display = 'none'; }

function toggleEditProfile() {
    document.getElementById('profile-bio-text').style.display = 'none';
    document.getElementById('profile-actions').style.display = 'none';
    document.getElementById('profile-edit-section').style.display = 'flex';
}

function cancelEditProfile() {
    document.getElementById('profile-edit-section').style.display = 'none';
    document.getElementById('profile-bio-text').style.display = 'block';
    document.getElementById('profile-actions').style.display = 'flex';
}

async function saveProfile() {
    if (!auth.currentUser || currentProfileUid !== auth.currentUser.uid) return;
    await db.collection('users').doc(auth.currentUser.uid).update({
        displayName: document.getElementById('edit-display-name').value.trim(),
        pfpUrl: document.getElementById('edit-pfp-url').value.trim() || 'https://via.placeholder.com/150',
        bio: document.getElementById('edit-bio').value.trim()
    });
    document.getElementById('profile-actions').style.display = 'flex';
    openProfile(auth.currentUser.uid);
}

// --- USER SETTINGS MODAL ---
function openSettings() {
    const user = auth.currentUser;
    if (!user) return;

    document.getElementById('settings-pfp-preview').src = currentUserData?.pfpUrl || 'https://via.placeholder.com/150';
    document.getElementById('settings-display-preview').innerText = resolveUserName(currentUserData, user.uid);
    document.getElementById('settings-email-preview').innerText = user.email;

    document.getElementById('settings-display-name').value = currentUserData?.displayName || '';
    document.getElementById('settings-pfp-url').value = currentUserData?.pfpUrl || '';
    document.getElementById('settings-bio').value = currentUserData?.bio || '';

    const statusEl = document.getElementById('settings-verify-status');
    const resendBtn = document.getElementById('settings-resend-verify-btn');
    if (user.emailVerified) {
        statusEl.innerText = "Verified ✓";
        statusEl.style.color = "#23a559";
        resendBtn.style.display = 'none';
    } else {
        statusEl.innerText = "Unverified";
        statusEl.style.color = "#da373c";
        resendBtn.style.display = 'inline-block';
    }

    document.getElementById('toggle-login-2fa').checked = !!currentUserData?.loginVerification;
    document.getElementById('mic-threshold-slider').value = micThreshold;
    document.getElementById('mic-threshold-val').innerText = micThreshold;

    document.getElementById('settings-modal').style.display = 'flex';
}

function closeSettings() { document.getElementById('settings-modal').style.display = 'none'; }

function switchSettingsTab(tabName, el) {
    document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
    el.classList.add('active');
    document.querySelectorAll('.settings-pane').forEach(p => p.style.display = 'none');
    document.getElementById(`stab-${tabName}`).style.display = 'block';
}

async function saveSettingsProfile() {
    if (!auth.currentUser) return;
    const newName = document.getElementById('settings-display-name').value.trim();
    const newPfp = document.getElementById('settings-pfp-url').value.trim() || 'https://via.placeholder.com/150';
    const newBio = document.getElementById('settings-bio').value.trim();

    await db.collection('users').doc(auth.currentUser.uid).update({
        displayName: newName,
        pfpUrl: newPfp,
        bio: newBio
    });

    document.getElementById('settings-pfp-preview').src = newPfp;
    document.getElementById('settings-display-preview').innerText = newName;
    alert("Account settings saved!");
}

async function toggleLogin2FA(enabled) {
    if (!auth.currentUser) return;
    await db.collection('users').doc(auth.currentUser.uid).update({
        loginVerification: enabled
    });
    if (enabled) {
        sessionStorage.setItem('2fa_verified_' + auth.currentUser.uid, 'true');
    }
}

async function sendPasswordReset() {
    if (!auth.currentUser) return;
    try {
        await auth.sendPasswordResetEmail(auth.currentUser.email);
        alert("Password reset email sent to " + auth.currentUser.email + "!");
    } catch (err) {
        alert(err.message);
    }
}

function setChatDensity(mode) {
    localStorage.setItem('chatDensity', mode);
    const msgs = document.getElementById('messages');
    if (mode === 'compact') msgs.classList.add('compact-mode');
    else msgs.classList.remove('compact-mode');
}

function setAccentTheme(accent, hover) {
    localStorage.setItem('accentColor', accent);
    localStorage.setItem('accentHover', hover);
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--accent-hover', hover);
}

function updateMicThreshold(val) {
    micThreshold = parseInt(val, 10);
    localStorage.setItem('micThreshold', String(micThreshold));
    document.getElementById('mic-threshold-val').innerText = micThreshold;
}

function applySavedAppearance() {
    const density = localStorage.getItem('chatDensity') || 'cozy';
    setChatDensity(density);
    const radio = document.querySelector(`input[name="density"][value="${density}"]`);
    if (radio) radio.checked = true;

    const accent = localStorage.getItem('accentColor');
    const hover = localStorage.getItem('accentHover');
    if (accent && hover) setAccentTheme(accent, hover);
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeSettings();
        closeProfile();
        closeServerModal();
        closeChannelModal();
        closeForwardModal();
        closeReactionModal();
    }
});
