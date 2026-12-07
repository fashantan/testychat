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

// --- AUTHENTICATION ---
const googleProvider = new firebase.auth.GoogleAuthProvider();
let currentUserData = null;
// --- APP INITIALIZATION & SIDEBAR ---
auth.onAuthStateChanged(user => {
    if (user) {
        document.getElementById('auth-container').style.display = 'none';
        document.getElementById('app-container').style.display = 'flex';
        
        // Listen to the logged-in user's profile live
        db.collection('users').doc(user.uid).onSnapshot(doc => {
            if (doc.exists) {
                currentUserData = doc.data();
                document.getElementById('current-user-email').innerText = currentUserData.displayName || currentUserData.username;
            }
        });

        loadOnlineUsers();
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
            
            // Clicking their name in the sidebar opens their profile
            userEl.onclick = () => openProfile(doc.id);
            
            const pfp = data.pfpUrl || 'https://via.placeholder.com/150';
            const name = data.displayName || data.username;
            
            userEl.innerHTML = `
                <div class="online-indicator"></div>
                <img src="${pfp}" style="width: 24px; height: 24px; border-radius: 50%; object-fit: cover;">
                <span>${name}</span>
            `;
            usersList.appendChild(userEl);
        });
    });
}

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
    const username = document.getElementById('signup-username').value.trim().toLowerCase();
    const email = document.getElementById('signup-email').value;
    const password = document.getElementById('signup-password').value;

    if (!username || username.includes(' ')) {
        return alert("Please enter a valid username with no spaces.");
    }

    try {
        // Check if username is taken
        const userCheck = await db.collection('users').where('username', '==', username).get();
        if (!userCheck.empty) return alert("Username is already taken!");

        const userCred = await auth.createUserWithEmailAndPassword(email, password);
        
        // Create full profile in database
        await db.collection('users').doc(userCred.user.uid).set({
            email: email,
            username: username,
            displayName: username, 
            pfpUrl: "https://via.placeholder.com/150", 
            role: ADMIN_EMAILS.includes(email) ? 'admin' : 'member',
            online: true
        });
    } catch (error) {
        alert(error.message);
    }
}

function signIn() {
    // Read from the new login-specific text boxes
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

// Ensure user goes offline when tab is closed or refreshed
window.addEventListener('beforeunload', () => {
    if (auth.currentUser) {
        const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/users/${auth.currentUser.uid}?updateMask.fieldPaths=online`;
        const body = JSON.stringify({ fields: { online: { booleanValue: false } } });
        navigator.sendBeacon(url, body);
    }
});

// Track Auth State & Presence
auth.onAuthStateChanged(async (user) => {
    if (user) {
        // Check if banned
        const banCheck = await db.collection('banned').doc(user.email).get();
        if (banCheck.exists) {
            alert("You have been banned from this server.");
            auth.signOut();
            return;
        }

        document.getElementById('auth-container').style.display = 'none';
        document.getElementById('app-container').style.display = 'flex';
        document.getElementById('current-user-email').innerText = user.email;
        
        // Mark user as online
        db.collection('users').doc(user.uid).set({
            email: user.email,
            online: true,
            lastSeen: firebase.firestore.FieldValue.serverTimestamp()
        });

        // Track when they close the tab to mark offline
        window.addEventListener('beforeunload', () => {
            db.collection('users').doc(user.uid).update({ online: false });
        });

        // Listen for admin muting
        db.collection('muted').doc(user.email).onSnapshot(doc => {
            isMuted = doc.exists;
        });

        loadMessages();
        loadOnlineUsers();
    } else {
        document.getElementById('auth-container').style.display = 'flex';
        document.getElementById('app-container').style.display = 'none';
    }
});

// --- MESSAGES & ADMIN COMMANDS ---
async function sendMessage() {
    if (isMuted) {
        alert("You are muted and cannot send messages.");
        return;
    }

    const input = document.getElementById('message-input');
    const text = input.value.trim();
    const userEmail = auth.currentUser.email;
    const isAdmin = ADMIN_EMAILS.includes(userEmail);

    if (text === '') return;

    // Admin Commands Logic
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

    // Normal Text Message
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

function switchChannel(channelId) {
    currentChannel = channelId;
    document.querySelector('#chat-header h2').innerText = `# ${channelId}`;

    // Highlight the active channel in the sidebar
    document.querySelectorAll('.channel').forEach(el => {
        el.classList.toggle('active', el.innerText === `# ${channelId}`);
    });

    // Stop listening to the old channel and load the new one
    if (unsubscribeMessages) unsubscribeMessages();
    loadMessages();
}

function loadMessages() {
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
                
                // Fallbacks just in case old messages don't have this data yet
                const name = data.displayName || "Unknown User";
                const pfp = data.pfpUrl || "https://via.placeholder.com/150";
                const uid = data.senderId;

                msgElement.innerHTML = `
                    <img src="${pfp}" class="msg-pfp" onclick="openProfile('${uid}')" title="View Profile">
                    <div class="msg-content">
                        <div class="msg-header">
                            <span class="msg-name" onclick="openProfile('${uid}')" title="View Profile">${name}</span>
                            <span class="msg-time">${time}</span>
                        </div>
                        <div class="msg-text">${data.text}</div>
                    </div>
                `;

                // Double-click to react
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
function loadOnlineUsers() {
    db.collection('users').where('online', '==', true).onSnapshot(snapshot => {
        const listDiv = document.getElementById('online-users-list');
        listDiv.innerHTML = '';
        snapshot.forEach(doc => {
            const email = doc.data().email;
            const name = email.split('@')[0];
            listDiv.innerHTML += `
                <div class="online-user">
                    <div class="online-indicator"></div>
                    <span>${name}</span>
                </div>
            `;
        });
    });
}

// --- VOICE CHAT (Beta) ---
function startVoiceChat() {
    alert("Voice chat signaling requires connecting to an Audio API. To test your mic locally, click OK.");
    navigator.mediaDevices.getUserMedia({ audio: true })
        .then(stream => {
            alert("Microphone connected! (Full peer-to-peer voice requires a WebRTC signaling library like PeerJS)");
            document.getElementById('voice-btn').innerText = "🎙️ Mic Active";
            document.getElementById('voice-btn').style.background = "#ed4245";
        })
        .catch(err => alert("Microphone access denied."));
}
// --- PROFILES ---
let currentProfileUid = null;

async function openProfile(uid) {
    currentProfileUid = uid;
    const modal = document.getElementById('profile-modal');
    const editBtn = document.getElementById('edit-profile-btn');
    const editSection = document.getElementById('profile-edit-section');
    const bioText = document.getElementById('profile-bio-text');
    
    // Reset the UI states
    editSection.style.display = 'none';
    bioText.style.display = 'block';
    
    try {
        const doc = await db.collection('users').doc(uid).get();
        if (doc.exists) {
            const data = doc.data();
            
            // Populate the card
            document.getElementById('profile-pfp').src = data.pfpUrl || 'https://via.placeholder.com/150';
            document.getElementById('profile-display-name').innerText = data.displayName || data.username;
            document.getElementById('profile-username').innerText = data.username;
            bioText.innerText = data.bio || "No bio yet.";
            
            // Populate the hidden edit fields
            document.getElementById('edit-display-name').value = data.displayName || '';
            document.getElementById('edit-pfp-url').value = data.pfpUrl || '';
            document.getElementById('edit-bio').value = data.bio || '';

            // If it is YOUR profile, show the Edit button
            if (auth.currentUser && uid === auth.currentUser.uid) {
                editBtn.style.display = 'block';
            } else {
                editBtn.style.display = 'none';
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
        
        // Reload the profile so you can see your changes instantly
        openProfile(auth.currentUser.uid);
    } catch (error) {
        alert("Error saving profile: " + error.message);
    }
}
