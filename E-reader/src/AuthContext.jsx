// src/AuthContext.jsx
// Holds the one shared copy of auth state. Subscribes to onAuthStateChanged once.
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
	onAuthStateChanged,
	signInWithPopup,
	signOut as firebaseSignOut,
	updateProfile as updateAuthProfile,
} from 'firebase/auth';
import { auth, googleProvider } from './config';
import { upsertUser, getUser, updateUser } from './Db';
import { AuthContext } from './UseAuth';

export function AuthProvider({ children }) {
	const [user,    setUser]    = useState(null);
	const [profile, setProfile] = useState(null);
	const [loading, setLoading] = useState(true);
	const [error,   setError]   = useState(null);
	// Each profile load takes a number; only the newest load may set the profile,
	// so a slow older read cannot overwrite a fresher one.
	const loadSeq = useRef(0);

	// Runs for every auth change and for retry(). Never leaves loading stuck on true.
	const handleAuthUser = useCallback(async (firebaseUser) => {
		const seq = ++loadSeq.current;
		setError(null);
		try {
			if (firebaseUser) {
				setUser(firebaseUser);
				// upsertUser will NOT overwrite color on existing users
				await upsertUser({
					uid:         firebaseUser.uid,
					displayName: firebaseUser.displayName,
					email:       firebaseUser.email,
					photoURL:    firebaseUser.photoURL,
					color:       '#c2783a',
				});
				const p = await getUser(firebaseUser.uid);
				if (seq === loadSeq.current) setProfile(p);
			} else {
				setUser(null);
				setProfile(null);
			}
		} catch (err) {
			console.error('Failed to load profile:', err);
			setError(err);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => onAuthStateChanged(auth, handleAuthUser), [handleAuthUser]);

	// Re-read the profile from Firestore (e.g. after sign-up saved the chosen name).
	const refreshProfile = useCallback(async () => {
		if (!auth.currentUser) return;
		const seq = ++loadSeq.current;
		const p = await getUser(auth.currentUser.uid);
		if (seq === loadSeq.current) setProfile(p);
	}, []);

	const retry = useCallback(() => {
		setLoading(true);
		return handleAuthUser(auth.currentUser);
	}, [handleAuthUser]);

	const signInWithGoogle = useCallback(async () => {
		await signInWithPopup(auth, googleProvider);
		// onAuthStateChanged handles the rest
	}, []);

	const signOut = useCallback(async () => {
		await firebaseSignOut(auth);
	}, []);

	// Update both the Firebase Auth profile and the Firestore user record,
	// then the shared profile, so every screen sees the change at once.
	const updateProfile = useCallback(async ({ displayName, color }) => {
		if (!auth.currentUser) return;
		const updates = {};
		if (displayName !== undefined) {
			await updateAuthProfile(auth.currentUser, { displayName });
			updates.displayName = displayName;
		}
		if (color !== undefined) updates.color = color;
		if (Object.keys(updates).length > 0) {
			await updateUser(auth.currentUser.uid, updates);
			setProfile((p) => ({ ...p, ...updates }));
		}
	}, []);

	const value = useMemo(
		() => ({ user, profile, loading, error, retry, refreshProfile, signInWithGoogle, signOut, updateProfile }),
		[user, profile, loading, error, retry, refreshProfile, signInWithGoogle, signOut, updateProfile],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
