import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AuthProvider } from "./AuthContext";
import ConfigError from "./screens/ConfigError";
import { missingEnv } from "./env";

const root = ReactDOM.createRoot(document.getElementById("root"));

if (missingEnv.length > 0) {
  root.render(<ConfigError missing={missingEnv} />);
} else {
  root.render(
    <React.StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </React.StrictMode>
  );
}
