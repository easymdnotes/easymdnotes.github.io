import { createRichNote } from "./rich-editor.js";

window.attachStickyEditor = async callbacks => {
  const root = document.getElementById("rich-note-root");
  const editor = await createRichNote(root, callbacks);
  root.addEventListener("input", event => {
    if (!event.isComposing) queueMicrotask(editor.capture);
  });
  root.addEventListener("compositionend", () => queueMicrotask(editor.capture));
  document.addEventListener("keydown", event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      editor.capture();
      callbacks.flush();
    }
  });
  return editor;
};
