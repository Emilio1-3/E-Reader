// src/screens/ConfigError.jsx
// Shown instead of the app when required VITE_ variables are missing.
export default function ConfigError({ missing }) {
  return (
    <div role="alert" style={{ minHeight:"100vh", background:"var(--paper)", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:"1rem", padding:"2rem", textAlign:"center", fontFamily:"'Lora', Georgia, serif" }}>
      <h1 style={{ fontSize:"1.4rem", fontWeight:700, color:"var(--ink)" }}>PageTurn is not configured.</h1>
      <p style={{ color:"var(--ink-faint)", fontSize:"0.9rem", maxWidth:520, lineHeight:1.6, wordBreak:"break-word" }}>
        Missing: {missing.join(", ")}
      </p>
    </div>
  );
}
