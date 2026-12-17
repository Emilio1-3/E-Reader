// src/AppContext.js
// App-wide state shared with the screens: page, session, navigate, user, profile.
// Kept out of App.jsx so that file only exports a component (fast refresh).
import { createContext, useContext } from "react";

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
