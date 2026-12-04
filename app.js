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

function signUp() {
    const email = document.getElementById('email').value;
    const password = document.getElementById('password').value;
    auth.createUserWithEmailAndPassword(email, password).catch(error => alert(error.message));
}

function signIn() {
    const email = document.getElementById('email').value;
    const password = document.getElementById('password').value;
    auth.signInWithEmailAndPassword(email, password).catch(error => alert(error.message));
}

function signOut() {
    auth.signOut();
}

auth.onAuthStateChanged(user => {
    if (user) {
        document.getElementById('auth-container').style.display = 'none';
        document.getElementById('chat-container').style.display = 'block';
        loadMessages();
    } else {
        document.getElementById('auth-container').style.display = 'block';
        document.getElementById('chat-container').style.display = 'none';
    }
});

function sendMessage() {
    const input = document.getElementById('message-input');
    const text = input.value;
    if (text.trim() === '') return;

    db.collection('messages').add({
        text: text,
        sender: auth.currentUser.email,
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
    input.value = '';
}

function loadMessages() {
    db.collection('messages').orderBy('timestamp').onSnapshot(snapshot => {
        const messagesDiv = document.getElementById('messages');
        messagesDiv.innerHTML = '';
        snapshot.forEach(doc => {
            const data = doc.data();
            const msgElement = document.createElement('div');
            msgElement.classList.add('message');
            const name = data.sender.split('@')[0];
            msgElement.innerText = `${name}: ${data.text}`;
            messagesDiv.appendChild(msgElement);
        });
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    });
}