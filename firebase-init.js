import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getFirestore, collection, getDocs, addDoc, updateDoc, deleteDoc, doc, query, orderBy, limit, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyCKKXbtZV3AqGev70H4X2LLmrnM2vx1YDk",
  authDomain: "rsdv-library.firebaseapp.com",
  projectId: "rsdv-library",
  storageBucket: "rsdv-library.firebasestorage.app",
  messagingSenderId: "142983942710",
  appId: "1:142983942710:web:b98bd35d06deab865dbe97",
  measurementId: "G-MRKD9NQTGK"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

// Делаем Firebase доступным глобально для app.js
window.FirebaseAPI = {
  db, auth,
  collection, getDocs, addDoc, updateDoc, deleteDoc, doc,
  query, orderBy, limit, onSnapshot,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut
};
