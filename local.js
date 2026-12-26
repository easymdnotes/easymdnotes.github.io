// Keep file handles and the last disk contents in memory for this tab only.
export async function readLocalFile(file, handle = null) {
  let raw;
  try {
    raw = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer());
  } catch { throw Error("无法读取文件，请选择 UTF-8 编码的 Markdown 文件。"); }
  const body = raw.replace(/^\uFEFF/, "");
  const text = body.replace(/\r\n?/g, "\n");
  return {
    id:"local-"+crypto.randomUUID(), title:file.name, savedTitle:file.name,
    saved:text, text, uploads:0, error:"",
    local:{handle, raw, bom:raw.startsWith("\uFEFF"), newline:body.match(/\r\n|\n|\r/)?.[0] || "\n"},
  };
}

export function localContents(n) {
  if (n.text === n.saved) return n.local.raw;
  return (n.local.bom ? "\uFEFF" : "") + n.text.replace(/\n/g, n.local.newline);
}

export async function writeLocalFile(n) {
  const {handle} = n.local;
  const text = n.text, raw = localContents(n);
  const onDisk = await handle.getFile();
  const baseline = new TextDecoder("utf-8", {ignoreBOM:true}).decode(await onDisk.arrayBuffer());
  if (baseline !== n.local.raw) throw Error("原文件已被其他应用修改，请下载副本。");
  const stream = await handle.createWritable();
  try { await stream.write(raw); await stream.close(); }
  catch (e) { await stream.abort().catch(()=>{}); throw e; }
  n.saved = text;
  n.local.raw = raw;
}

export async function listMarkdownFiles(directory, prefix = "") {
  const entries = [];
  for await (const handle of directory.values()) {
    const path = prefix + handle.name;
    if (handle.kind === "directory") entries.push(...await listMarkdownFiles(handle, path + "/"));
    else if (/\.(md|markdown|mdown)$/i.test(handle.name)) entries.push({path, handle});
  }
  return entries;
}

export function renderFileTree(root, name, entries, onSelect) {
  const label = document.createElement("strong");
  label.textContent = name;
  root.replaceChildren(label);
  const branches = new Map([["", root]]);
  for (const entry of entries) {
    let parent = root, key = "";
    const parts = entry.path.split("/");
    for (const part of parts.slice(0, -1)) {
      key += part + "/";
      if (!branches.has(key)) {
        const branch = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = part;
        branch.append(summary);
        parent.append(branch);
        branches.set(key, branch);
      }
      parent = branches.get(key);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = parts.at(-1);
    button.title = entry.path;
    button.addEventListener("click", () => onSelect(entry));
    parent.append(button);
    entry.button = button;
  }
}
