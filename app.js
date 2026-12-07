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

// --- ADMIN SETTINGS ---
const ADMIN_EMAILS = ["fashantan18@gmail.com", "ffeisalahmad33@iskl.edu.my"];
let isMuted = false;
let currentUserData = null;
let usersCache = {};

// --- AUTHENTICATION ---
const googleProvider = new firebase.auth.GoogleAuthProvider();

function toggleAuth() {
    const loginBox = document.getElementById('login-box');
    const signupBox = document.getElementById('signup-box');
    if (loginBox.style.display === 'none') {
        loginBox.style.display = 'block';
        signupBox.style.display = 'none';
    } else {
        loginBox.style.display = 'none';
        signupBox.style.display = 'block';
    }
}

function signInWithGoogle() {
    auth.signInWithPopup(googleProvider).catch(err => alert(err.message));
}

async function signUp() {
    const email = document.getElementById('signup-email').value.trim();
    const password = document.getElementById('signup-password').value;
    
    if (!email || !password) return alert("Please enter an email and password.");

    // --- FEATURE 2: Extract the first part of the email ---
    const emailPrefix = email.split('@')[0].toLowerCase();

    try {
        const userCred = await auth.createUserWithEmailAndPassword(email, password);
        
        await db.collection('users').doc(userCred.user.uid).set({
            email: email,
            username: emailPrefix,     // Uses the email prefix!
            displayName: emailPrefix,  // Uses the email prefix!
            pfpUrl: "https://via.placeholder.com/150", 
            role: ADMIN_EMAILS.includes(email) ? 'admin' : 'member',
            online: true
        });
    } catch (error) {
        alert(error.message);
    }
}

function signIn() {
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    auth.signInWithEmailAndPassword(email, password).catch(error => alert(error.message));
}

function signOut() {
    if(auth.currentUser) {
        db.collection('users').doc(auth.currentUser.uid).update({ online: false })
          .then(() => auth.signOut());
    } else {
        auth.signOut();
    }
}

// Keepalive offline tracking when tab closes
window.addEventListener('beforeunload', () => {
    if (auth.currentUser) {
        const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/users/${auth.currentUser.uid}?updateMask.fieldPaths=online`;
        const body = JSON.stringify({ fields: { online: { booleanValue: false } } });
        navigator.sendBeacon(url, body);
    }
});

// --- APP INITIALIZATION (Merged) ---
auth.onAuthStateChanged(async (user) => {
    if (user) {
        // 1. Check if banned
        const banCheck = await db.collection('banned').doc(user.email).get();
        if (banCheck.exists) {
            alert("You have been banned from this server.");
            auth.signOut();
            return;
        }

        document.getElementById('auth-container').style.display = 'none';
        document.getElementById('app-container').style.display = 'flex';
        
        // --- FEATURE 2: Ensure user exists in DB with Email Prefix ---
        const userRef = db.collection('users').doc(user.uid);
        const userDoc = await userRef.get();
        
        if (!userDoc.exists) {
            const emailPrefix = user.email.split('@')[0];
            await userRef.set({
                email: user.email,
                username: emailPrefix,
                displayName: user.displayName || emailPrefix, // Google might provide a real name
                pfpUrl: user.photoURL || "https://via.placeholder.com/150",
                role: ADMIN_EMAILS.includes(user.email) ? 'admin' : 'member',
                online: true,
                lastSeen: firebase.firestore.FieldValue.serverTimestamp()
            });
        } else {
            userRef.update({ 
                online: true, 
                lastSeen: firebase.firestore.FieldValue.serverTimestamp() 
            }).catch(err => console.log("Login init:", err));
        }

        // --- FEATURE 1: Live Global User Cache ---
        // Listens to ALL profiles live. If someone updates their profile, it refreshes the chat instantly.
        db.collection('users').onSnapshot(snapshot => {
            let cacheExisted = Object.keys(usersCache).length > 0;
            snapshot.forEach(doc => {
                usersCache[doc.id] = doc.data();
            });
            
            // If a profile updates while we are looking at the chat, reload the messages to show the new avatar
            if (cacheExisted && currentChannel) {
                loadMessages();
            }
        });

        // 3. Listen to the logged-in user's profile live
        db.collection('users').doc(user.uid).onSnapshot(doc => {
            if (doc.exists) {
                currentUserData = doc.data();
                document.getElementById('current-user-email').innerText = currentUserData.displayName || currentUserData.username;
            }
        });

        // 4. Listen for admin muting
        // 4. Listen for admin muting
        db.collection('muted').doc(user.email).onSnapshot(doc => {
            isMuted = doc.exists;
        });

        // 5. NEW: Listen for Direct Messages live
        db.collection('users').doc(user.uid).collection('dms').onSnapshot(snapshot => {
            const dmList = document.getElementById('dm-list');
            if (!dmList) return;
            dmList.innerHTML = ''; 
            
            snapshot.forEach(doc => {
                const targetUid = doc.id;
                const dmId = 'dm_' + getDMId(user.uid, targetUid);
                
                const targetUser = usersCache[targetUid] || {};
                const targetName = targetUser.displayName || targetUser.username || "Unknown User";
                
                const dmTab = document.createElement('div');
                dmTab.className = 'channel';
                dmTab.innerText = `👤 ${targetName}`;
                dmTab.onclick = () => switchChannel(dmId, `👤 ${targetName}`);
                
                if (currentChannel === dmId) dmTab.classList.add('active');
                
                dmList.appendChild(dmTab);
            });
        });

        loadOnlineUsers();
        if (typeof loadVoiceLounge === "function") loadVoiceLounge();
        switchChannel('general');
    } else {
        document.getElementById('auth-container').style.display = 'flex';
        document.getElementById('app-container').style.display = 'none';
        currentUserData = null;
    }
});

function loadOnlineUsers() {
    db.collection('users').where('online', '==', true).onSnapshot(snapshot => {
        const usersList = document.getElementById('online-users-list');
        usersList.innerHTML = '';
        
        snapshot.forEach(doc => {
            const data = doc.data();
            const userEl = document.createElement('div');
            userEl.classList.add('online-user');
            
            userEl.onclick = () => openProfile(doc.id);
            
            const pfp = data.pfpUrl || 'https://via.placeholder.com/150';
            
            // --- FIX: Fallback for older accounts missing a username ---
            let name = data.displayName || data.username;
            if (!name || name === "undefined") {
                if (data.email) {
                    name = data.email.split('@')[0];
                } else {
                    name = "Unknown User";
                }
            }
            
            userEl.innerHTML = `
                <div class="online-indicator"></div>
                <img src="${pfp}" style="width: 24px; height: 24px; border-radius: 50%; object-fit: cover;">
                <span>${name}</span>
            `;
            usersList.appendChild(userEl);
        });
    });
}

// --- MESSAGES & ADMIN COMMANDS ---
async function sendMessage() {
    if (isMuted) {
        alert("You are muted and cannot send messages.");
        return;
    }

    const input = document.getElementById('message-input');
    const text = input.value.trim();
    if (text === '') return;

    const userEmail = auth.currentUser.email;
    const isAdmin = ADMIN_EMAILS.includes(userEmail);

    if (text.startsWith('/') && isAdmin) {
        const parts = text.split(' ');
        const command = parts[0].toLowerCase();
        const targetEmail = parts[1];

        if (!targetEmail) {
            alert("Please specify an email. Example: /kick target@email.com");
            return;
        }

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
            sendSystemMessage(`${targetEmail} was kicked by Admin. (They can reconnect)`);
        }
        
        input.value = '';
        return; 
    }

    db.collection('channels').doc(currentChannel).collection('messages').add({
        text: text,
        senderId: auth.currentUser.uid,
        displayName: currentUserData.displayName || currentUserData.username,
        pfpUrl: currentUserData.pfpUrl || 'https://via.placeholder.com/150',
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });

    input.value = '';
}

function sendSystemMessage(text) {
    db.collection('channels').doc(currentChannel).collection('messages').add({
        text: text,
        sender: "SYSTEM",
        isSystem: true,
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
}

let currentChannel = 'general';
let unsubscribeMessages = null;

function switchChannel(channelId, displayName = null) {
    currentChannel = channelId;
    
    // Use the custom display name (for DMs) or default to # channelId
    const headerText = displayName ? displayName : `# ${channelId}`;
    document.querySelector('#chat-header h2').innerText = headerText;

    // Highlight the correct tab in the sidebar
    document.querySelectorAll('.channel').forEach(el => {
        el.classList.remove('active');
        if (el.innerText === headerText) el.classList.add('active');
    });

    if (unsubscribeMessages) unsubscribeMessages();
    loadMessages();
}

function loadMessages() {
    if (unsubscribeMessages) unsubscribeMessages(); 

    const messagesRef = db.collection('channels').doc(currentChannel).collection('messages');

    unsubscribeMessages = messagesRef.orderBy('timestamp').onSnapshot(snapshot => {
        const messagesDiv = document.getElementById('messages');
        messagesDiv.innerHTML = '';

        snapshot.forEach(doc => {
            const data = doc.data();
            const msgElement = document.createElement('div');

            if (data.isSystem) {
                msgElement.classList.add('sys-message');
                msgElement.innerText = data.text;
            } else {
                msgElement.classList.add('message');
                const time = data.timestamp ? data.timestamp.toDate().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : '';
                
                const uid = data.senderId;
                const safeUid = uid || 'legacy'; // Safety net for old messages without an ID
                
                // --- BULLETPROOF NAME RESOLUTION ---
                let name = usersCache[uid]?.displayName || data.displayName;
                
                // If it is blank, OR if a past glitch literally saved the word "undefined"
                if (!name || name === "undefined" || name === "null") {
                    if (data.sender && typeof data.sender === 'string') {
                        name = data.sender.split('@')[0];
                    } else if (data.email && typeof data.email === 'string') {
                        name = data.email.split('@')[0];
                    } else if (data.username) {
                        name = data.username;
                    } else {
                        name = "Unknown User";
                    }
                }

                const pfp = usersCache[uid]?.pfpUrl || data.pfpUrl || "https://via.placeholder.com/150";

                msgElement.innerHTML = `
                    <img src="${pfp}" class="msg-pfp" onclick="if('${safeUid}' !== 'legacy') openProfile('${safeUid}')" title="View Profile">
                    <div class="msg-content" style="width: 100%;">
                        <div class="msg-header">
                            <span class="msg-name" onclick="if('${safeUid}' !== 'legacy') openProfile('${safeUid}')" title="View Profile">${name}</span>
                            <span class="msg-time">${time}</span>
                        </div>
                        <div class="msg-text">${data.text}</div>
                    </div>
                    
                    <!-- 3-Dot Menu -->
                    <div class="msg-actions" onclick="toggleMsgMenu(event, '${doc.id}')">
                        ⋮
                        <div class="msg-dropdown" id="dropdown-${doc.id}">
                            <div class="msg-dropdown-item" onclick="replyToMessage('${doc.id}', '${name}')">Reply</div>
                            <div class="msg-dropdown-item" onclick="forwardMessage('${doc.id}')">Forward</div>
                            <div class="msg-dropdown-item" onclick="showMoreReactions('${doc.id}')">More Reactions...</div>
                        </div>
                    </div>
                `;

                msgElement.ondblclick = () => {
                    const currentReaction = data.reaction || '';
                    messagesRef.doc(doc.id).update({
                        reaction: currentReaction ? '' : '❤️'
                    });
                };

                if (data.reaction) {
                    const reactElement = document.createElement('span');
                    reactElement.innerText = data.reaction;
                    msgElement.appendChild(reactElement);
                }
            }
            messagesDiv.appendChild(msgElement);
        });
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    });
}

// --- VOICE CHAT LOGIC ---
let audioContext = null;
let analyser = null;
let microphone = null;
let speechLoop = null;
let activeVoiceStream = null;

// Listens to Firestore to show who is currently in the Voice Lounge
function loadVoiceLounge() {
    db.collection('voice_lounge').onSnapshot(snapshot => {
        const list = document.getElementById('voice-users-list');
        if(!list) return;
        list.innerHTML = '';

        snapshot.forEach(doc => {
            const data = doc.data();
            const div = document.createElement('div');
            div.classList.add('voice-participant');
            
            div.innerHTML = `
                <img src="${data.pfpUrl}" id="vpfp-${doc.id}" class="voice-pfp">
                <span>${data.displayName}</span>
            `;
            list.appendChild(div);
        });
    });
}

async function toggleVoice() {
    if (activeVoiceStream) {
        leaveVoice();
    } else {
        joinVoice();
    }
}

async function joinVoice() {
    try {
        // 1. Ask for mic permission
        activeVoiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        
        // 2. Set up Web Audio API to detect volume
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        microphone = audioContext.createMediaStreamSource(activeVoiceStream);
        microphone.connect(analyser);

        // 3. Add yourself to the database so others see you in the sidebar
        await db.collection('voice_lounge').doc(auth.currentUser.uid).set({
            displayName: currentUserData.displayName || currentUserData.username,
            pfpUrl: currentUserData.pfpUrl || 'https://via.placeholder.com/150'
        });

        // 4. Change header button to red disconnect
        const btn = document.getElementById('voice-btn');
        if(btn) {
            btn.innerText = "Disconnect Voice";
            btn.style.background = "#da373c";
            btn.onclick = leaveVoice;
        }

        // 5. Start checking microphone volume
        detectSpeaking();

    } catch (err) {
        alert("Microphone access is required to join Voice Channels.");
    }
}

function leaveVoice() {
    // Stop audio detection loop
    cancelAnimationFrame(speechLoop);
    if (audioContext) audioContext.close();
    
    // Turn off the microphone hardware
    if (activeVoiceStream) {
        activeVoiceStream.getTracks().forEach(track => track.stop());
        activeVoiceStream = null;
    }

    // Remove yourself from the database
    if (auth.currentUser) {
        db.collection('voice_lounge').doc(auth.currentUser.uid).delete();
    }
    
    // Reset header button
    const btn = document.getElementById('voice-btn');
    if(btn) {
        btn.innerText = "🎙️ Join Voice (Beta)";
        btn.style.background = "#23a559";
        btn.onclick = toggleVoice;
    }
}

function detectSpeaking() {
    if (!analyser) return;
    
    // Read volume data
    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(dataArray);

    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) { sum += dataArray[i]; }
    const averageVolume = sum / dataArray.length;

    // Find your own avatar in the sidebar
    const myPfp = document.getElementById(`vpfp-${auth.currentUser.uid}`);
    
    if (myPfp) {
        // If volume is above 15, trigger the green glowing outline
        if (averageVolume > 15) { 
            myPfp.classList.add('speaking');
        } else {
            myPfp.classList.remove('speaking');
        }
    }

    // Run this check again on the next visual frame
    speechLoop = requestAnimationFrame(detectSpeaking);
}

// Ensure user is removed from voice channel if they close the tab
window.addEventListener('beforeunload', () => {
    if (activeVoiceStream && auth.currentUser) {
        leaveVoice();
    }
});

// --- PROFILES ---
let currentProfileUid = null;

async function openProfile(uid) {
    // Stop the function if they click a legacy message that has no ID attached
    if (!uid || uid === 'legacy' || uid === 'undefined') {
        alert("This is an older message. No profile is attached to it.");
        return;
    }

    currentProfileUid = uid;
    const modal = document.getElementById('profile-modal');
    const editBtn = document.getElementById('edit-profile-btn');
    const editSection = document.getElementById('profile-edit-section');
    const bioText = document.getElementById('profile-bio-text');
    
    editSection.style.display = 'none';
    bioText.style.display = 'block';
    
    try {
        const doc = await db.collection('users').doc(uid).get();
        if (doc.exists) {
            const data = doc.data();
            
            // --- FIX: Smart fallbacks for legacy users ---
            const fallbackName = data.email ? data.email.split('@')[0] : "Unknown";
            const finalDisplayName = data.displayName || data.username || fallbackName;
            const finalUsername = data.username ? `@${data.username}` : `@${fallbackName}`;
            
            document.getElementById('profile-pfp').src = data.pfpUrl || 'https://via.placeholder.com/150';
            document.getElementById('profile-display-name').innerText = finalDisplayName;
            document.getElementById('profile-username').innerText = finalUsername;
            bioText.innerText = data.bio || "No bio yet.";
            
            document.getElementById('edit-display-name').value = data.displayName || '';
            document.getElementById('edit-pfp-url').value = data.pfpUrl || '';
            document.getElementById('edit-bio').value = data.bio || '';

            // Toggle Edit vs Message/Add Friend buttons
            // Check if it's the current user's profile
            if (auth.currentUser && uid === auth.currentUser.uid) {
                document.getElementById('edit-profile-btn').style.display = 'block';
                document.getElementById('dm-btn').style.display = 'none';
                document.getElementById('add-friend-btn').style.display = 'none';
            } else {
                document.getElementById('edit-profile-btn').style.display = 'none';
                document.getElementById('dm-btn').style.display = 'block';
                document.getElementById('add-friend-btn').style.display = 'block';
            }
            
            modal.style.display = 'flex';
        }
    } catch (error) {
        console.error("Error loading profile:", error);
    }
}

function closeProfile() {
    document.getElementById('profile-modal').style.display = 'none';
}

function toggleEditProfile() {
    document.getElementById('profile-bio-text').style.display = 'none';
    document.getElementById('edit-profile-btn').style.display = 'none';
    document.getElementById('profile-edit-section').style.display = 'flex';
}

async function saveProfile() {
    if (!auth.currentUser || currentProfileUid !== auth.currentUser.uid) return;
    
    const newDisplayName = document.getElementById('edit-display-name').value;
    const newPfpUrl = document.getElementById('edit-pfp-url').value;
    const newBio = document.getElementById('edit-bio').value;
    
    try {
        await db.collection('users').doc(auth.currentUser.uid).update({
            displayName: newDisplayName,
            pfpUrl: newPfpUrl,
            bio: newBio
        });
        
        openProfile(auth.currentUser.uid);
    } catch (error) {
        alert("Error saving profile: " + error.message);
    }
}

// --- NEW ACTION HANDLERS (3-Dot Menu & Modals) ---

// Toggle 3-Dot Dropdown
function toggleMsgMenu(event, msgId) {
    event.stopPropagation(); // Prevents double-clicking the message
    
    // Close any other open dropdowns first
    document.querySelectorAll('.msg-dropdown.show').forEach(dropdown => {
        if(dropdown.id !== `dropdown-${msgId}`) dropdown.classList.remove('show');
    });
    
    document.getElementById(`dropdown-${msgId}`).classList.toggle('show');
}

// Close dropdowns if user clicks anywhere else on the screen
window.onclick = function(event) {
    if (!event.target.matches('.msg-actions')) {
        document.querySelectorAll('.msg-dropdown.show').forEach(dropdown => {
            dropdown.classList.remove('show');
        });
    }
}

// Message Actions (Ready to be wired to Firestore)
function replyToMessage(msgId, name) { 
    const input = document.getElementById('message-input');
    input.value = `@${name} `;
    input.focus();
}
function forwardMessage(msgId) { alert("Forward feature UI coming next!"); }
function showMoreReactions(msgId) { alert("Reaction picker coming next!"); }

// Profile Actions (Ready to be wired to Firestore)
function getDMId(uid1, uid2) {
    // Sorts UIDs so both users always generate the exact same room ID
    return uid1 < uid2 ? uid1 + '_' + uid2 : uid2 + '_' + uid1;
}

async function startDM(targetUid) {
    if (!auth.currentUser) return;
    const myUid = auth.currentUser.uid;
    
    // Save the connection so the tab appears in BOTH users' sidebars permanently
    await db.collection('users').doc(myUid).collection('dms').doc(targetUid).set({ active: true });
    await db.collection('users').doc(targetUid).collection('dms').doc(myUid).set({ active: true });
    
    const dmId = 'dm_' + getDMId(myUid, targetUid);
    const targetUser = usersCache[targetUid];
    const targetName = targetUser ? (targetUser.displayName || targetUser.username) : "Unknown User";
    
    closeProfile();
    switchChannel(dmId, `👤 ${targetName}`);
}
function addFriend(uid) { alert("Friend request sent!"); }
