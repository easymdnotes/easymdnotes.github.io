export function createStickyWindow({ read, edit, flush, upload, saveShortcut }) {
  let view = null;
  let opening = false;

  function render() {
    if (!view || view.win.closed) return;
    const state = read();
    view.win.document.title = state.title;
    view.heading.textContent = state.title;
    if (view.input.value !== state.text) view.input.value = state.text;
    view.input.readOnly = !state.editable;
    if(state.local)view.input.removeAttribute("maxlength");else view.input.maxLength=160000;
    if (view.rich && !view.source) {
      view.rich.setMarkdown(state.text);
      if (view.editable !== state.editable) view.rich.setEditable(state.editable);
      view.editable = state.editable;
    }
    view.status.textContent = view.failed ? "可视化编辑加载失败，已切换至源码" : state.status;
  }

  function mount(win) {
    const doc = win.document;
    doc.documentElement.lang = "zh-CN";
    const style = doc.createElement("link");
    style.rel = "stylesheet";
    style.href = new URL("./sticky.css", import.meta.url).href;
    doc.head.append(style);
    const heading = doc.createElement("h1");
    heading.id = "note-title";
    const input = doc.createElement("textarea");
    input.maxLength = 160000;
    input.setAttribute("aria-labelledby", heading.id);
    input.placeholder = "写点什么…";
    const status = doc.createElement("footer");
    status.setAttribute("role", "status");
    const header = doc.createElement("header");
    const toggle = doc.createElement("button");
    toggle.type = "button";
    toggle.textContent = "源码";
    toggle.disabled = true;
    header.append(heading, toggle);
    const frame = doc.createElement("iframe");
    frame.title = "可视化便签编辑器";
    frame.src = new URL("./sticky-editor.html", import.meta.url).href;
    input.hidden = true;
    const current = { win, heading, input, status, rich: null, source: false };
    view = current;
    frame.addEventListener("load", async () => {
      try {
        const rich = await frame.contentWindow.attachStickyEditor({
          changed(value) { if (view === current && !current.source) edit(value); },
          upload, flush:saveShortcut,
        });
        if (view !== current) return;
        current.rich = rich;
        toggle.disabled = false;
        render();
        rich.focus();
      } catch {
        if (view !== current) return;
        current.failed = current.source = true;
        frame.hidden = true;
        input.hidden = false;
        render();
      }
    }, { once: true });
    toggle.addEventListener("click", () => {
      if (!current.source) current.rich.capture();
      current.source = !current.source;
      frame.hidden = current.source;
      input.hidden = !current.source;
      toggle.textContent = current.source ? "可视化" : "源码";
      render();
      if (current.source) input.focus();
      else current.rich.focus();
    });
    doc.body.replaceChildren(header, frame, input, status);
    input.addEventListener("input", () => edit(input.value));
    doc.addEventListener("keydown", event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveShortcut();
      }
    });
    win.addEventListener("pagehide", () => {
      if (view === current) {
        if (!current.source) current.rich?.capture();
        view = null;
      }
      flush();
    }, { once: true });
    render();
  }

  async function open() {
    if (view && !view.win.closed) { view.win.focus(); return; }
    if (opening) return;
    opening = true;
    try {
      let win;
      if (window.documentPictureInPicture?.requestWindow && window.top === window) {
        try { win = await window.documentPictureInPicture.requestWindow({ width: 360, height: 300 }); }
        catch { /* Fall back when the browser declines picture-in-picture. */ }
      }
      if (!win) win = window.open("", "_blank", "popup,width=360,height=300,resizable=yes");
      if (!win) throw new Error("Popup blocked");
      mount(win);
    } finally { opening = false; }
  }

  window.addEventListener("pagehide", () => { if (view && !view.win.closed) view.win.close(); });
  return { open, render };
}
