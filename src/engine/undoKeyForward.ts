/**
 * Cmd/Ctrl+Z pressed while the SANDBOXED 3D view holds the focus (a click to
 * orbit moves it into the frame, whose keys never reach the app's window) —
 * a LEAF shared by the preview document and the app (owner, 2026-12-15:
 * "undo keys should work anywhere where the mouse is").
 *
 * The stage posts `{ type: UNDO_KEY_MESSAGE, redo }` (UNDO_KEY_SCRIPT);
 * ShaderPreview takes it only from its own frame, and only while that frame
 * really is the focused element, then re-announces it on the window as
 * UNDO_KEY_EVENT for useSyncEngine, whose undo handler runs it. Forgeable like
 * every stage message: a shader can at worst step the history while the user
 * has the 3D view focused, and redo steps it back.
 */

export const UNDO_KEY_MESSAGE = 'fs:undo-key';

/** The window event ShaderPreview dispatches, `detail: { redo: boolean }`. */
export const UNDO_KEY_EVENT = 'fs:undo-key';

export const UNDO_KEY_SCRIPT = `<script>
  (function () {
    window.addEventListener("keydown", function (e) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (String(e.key).toLowerCase() !== "z") return;
      e.preventDefault();
      try { window.parent.postMessage({ type: "${UNDO_KEY_MESSAGE}", redo: !!e.shiftKey }, "*"); } catch (err) {}
    }, true);
  })();
<${''}/script>`;
