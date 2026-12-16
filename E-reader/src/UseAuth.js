// src/UseAuth.js
// Thin hook over the single auth state held by <AuthProvider> (src/AuthContext.jsx).
import { createContext, useContext } from 'react';

export const AuthContext = createContext(null);

export function useAuth() {
	const ctx = useContext(AuthContext);
	if (!ctx) throw new Error('useAuth() must be used inside <AuthProvider>');
	return ctx;
}
