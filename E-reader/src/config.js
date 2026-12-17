// src/config.js
// Firebase, from the VITE_FIREBASE_* variables (src/env.js). When any is
// missing nothing is initialised (getAuth would throw on a missing key);
// index.jsx shows the "not configured" screen instead of the app.
import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { firebaseConfig, missingEnv } from "./env";

const app = missingEnv.length === 0 ? initializeApp(firebaseConfig) : null;

export const auth           = app ? getAuth(app) : null;
export const db             = app ? getFirestore(app) : null;
export const googleProvider = new GoogleAuthProvider();
