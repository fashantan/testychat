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

function signInWithGoogle() {
    auth.signInWithPopup(googleProvider).catch(err => alert(err.message));
}

function signOut() {
    // Set user as offline before signing out
    if(auth.currentUser) {
        db.collection('users').doc(auth.currentUser.uid).update({ online: false })
          .then(() => auth.signOut());
    } else {
        auth.signOut();
    }
}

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
    const fileInput = document.getElementById('file-input');
    const text = input.value.trim();
    const file = fileInput.files[0];
    const userEmail = auth.currentUser.email;
    const isAdmin = ADMIN_EMAILS.includes(userEmail);

    if (text === '' && !file) return;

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
            // Real kick requires backend functions, but we can fake it by marking them offline.
        }
        
        input.value = '';
        return; 
    }

    // Normal Message with optional File Upload
    let imageUrl = null;
    if (file) {
        input.placeholder = "Uploading file...";
        const storageRef = storage.ref(`uploads/${Date.now()}_${file.name}`);
        await storageRef.put(file);
        imageUrl = await storageRef.getDownloadURL();
        fileInput.value = ''; // clear file
    }

    db.collection('messages').add({
        text: text,
        sender: userEmail,
        imageUrl: imageUrl,
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });

    input.value = '';
    input.placeholder = "Type a message or command (e.g., /kick)...";
}

function sendSystemMessage(text) {
    db.collection('messages').add({
        text: text,
        sender: "SYSTEM",
        isSystem: true,
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
}

function loadMessages() {
    db.collection('messages').orderBy('timestamp').onSnapshot(snapshot => {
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
                const name = data.sender.split('@')[0];
                const time = data.timestamp ? data.timestamp.toDate().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : '';
                
                let content = `
                    <div class="msg-header">
                        <span class="msg-name">${name}</span>
                        <span class="msg-time">${time}</span>
                    </div>
                    <div class="msg-text">${data.text}</div>
                `;
                
                if (data.imageUrl) {
                    content += `<img src="${data.imageUrl}" class="msg-image" onclick="window.open('${data.imageUrl}', '_blank')">`;
                }
                
                msgElement.innerHTML = content;
                
                // Add basic reaction functionality on click
                msgElement.ondblclick = () => {
                    const currentReaction = data.reaction || '';
                    db.collection('messages').doc(doc.id).update({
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