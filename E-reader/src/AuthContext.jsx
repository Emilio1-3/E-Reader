// src/AuthContext.jsx
// Holds the one shared copy of auth state. Subscribes to onAuthStateChanged once.
import { useState, useEffect, useCallback, useMemo } from 'react';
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

	useEffect(() => {
		const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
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
				setProfile(await getUser(firebaseUser.uid));
			} else {
				setUser(null);
				setProfile(null);
			}
			setLoading(false);
		});
		return unsub;
	}, []);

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
		() => ({ user, profile, loading, signInWithGoogle, signOut, updateProfile }),
		[user, profile, loading, signInWithGoogle, signOut, updateProfile],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
