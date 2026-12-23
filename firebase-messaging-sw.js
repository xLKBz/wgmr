// Reminders: lets the browser show WGMR notifications even when the site is closed.
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
    apiKey: "AIzaSyD5ARDaODG3mQ969I6Ckhy5sjR74ZoR59s",
    authDomain: "wgmr-bafc3.firebaseapp.com",
    projectId: "wgmr-bafc3",
    storageBucket: "wgmr-bafc3.firebasestorage.app",
    messagingSenderId: "893968772710",
    appId: "1:893968772710:web:00f2eeb70b659d05f907a7"
  });
firebase.messaging();
