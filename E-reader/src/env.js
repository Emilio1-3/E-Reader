// src/env.js
// The app's configuration, read from VITE_ variables (see .env.example).
// Every VITE_ variable is built into the browser bundle, so only values that
// are public by design belong here, never a secret.
const env = import.meta.env;

const value = (name) => String(env[name] ?? "").trim();

/** Without these the app cannot start (Firebase sign-in and data). */
export const REQUIRED_ENV = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID",
];

/** Names of required variables that are missing or empty. */
export const missingEnv = REQUIRED_ENV.filter((name) => !value(name));

export const firebaseConfig = {
  apiKey:            value("VITE_FIREBASE_API_KEY"),
  authDomain:        value("VITE_FIREBASE_AUTH_DOMAIN"),
  projectId:         value("VITE_FIREBASE_PROJECT_ID"),
  storageBucket:     value("VITE_FIREBASE_STORAGE_BUCKET"),
  messagingSenderId: value("VITE_FIREBASE_MESSAGING_SENDER_ID"),
  appId:             value("VITE_FIREBASE_APP_ID"),
};

// Optional: without them only music is unavailable (the music panel says so).
export const spotifyClientId    = value("VITE_SPOTIFY_CLIENT_ID");
export const spotifyRedirectUri = value("VITE_SPOTIFY_REDIRECT") || window.location.origin + "/";
