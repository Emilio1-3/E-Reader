// src/screens/ConfirmDialog.jsx
// The confirm dialog first used for End Room in the reader; shared so the home
// screen ("My books") can use it without loading the reader's code.
export default function ConfirmDialog({ icon, title, body, confirmLabel, onConfirm, onCancel }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} style={{ position: "fixed", inset: 0, background: "rgba(26,18,8,0.55)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem" }}>
      <div className="pop-in" style={{ background: "#fff", borderRadius: 20, padding: "2rem", maxWidth: 360, width: "100%", boxShadow: "0 24px 64px rgba(26,18,8,0.25)", textAlign: "center" }}>
        {icon && <div style={{ fontSize: "2rem", marginBottom: "0.75rem" }}>{icon}</div>}
        <h3 style={{ fontFamily: "'Lora', serif", fontSize: "1.2rem", fontWeight: 700, color: "var(--ink)", marginBottom: "0.5rem" }}>{title}</h3>
        <p style={{ color: "var(--ink-faint)", fontSize: "0.88rem", lineHeight: 1.6, marginBottom: "1.5rem" }}>{body}</p>
        <div style={{ display: "flex", gap: "0.75rem" }}>
          <button onClick={onCancel} style={{ flex: 1, padding: "0.75rem", border: "1.5px solid var(--paper-deep)", borderRadius: 12, color: "var(--ink-soft)", fontSize: "0.9rem", fontWeight: 600, background: "none", cursor: "pointer" }}>
            Cancel
          </button>
          <button onClick={onConfirm} style={{ flex: 1, padding: "0.75rem", background: "linear-gradient(135deg, #c0392b, #e74c3c)", border: "none", borderRadius: 12, color: "#fff", fontSize: "0.9rem", fontWeight: 700, cursor: "pointer", boxShadow: "0 4px 16px rgba(192,57,43,0.35)" }}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The End Room confirm, as the reader has always shown it. */
export function EndRoomDialog({ onConfirm, onCancel }) {
  return (
    <ConfirmDialog
      icon="📕"
      title="End this room?"
      body="This will permanently delete the room and the book for both readers. This cannot be undone."
      confirmLabel="End Room"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
