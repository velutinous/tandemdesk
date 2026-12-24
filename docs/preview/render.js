// Turns a model's reply into page elements. Everything is added as plain
// text, never as HTML, so nothing a model writes can run in the page.
function inline(parent, text) {
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const el = document.createElement(m[0][0] === "`" ? "code" : "strong");
    el.textContent = m[0][0] === "`" ? m[0].slice(1, -1) : m[0].slice(2, -2);
    parent.append(el);
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

export function blocks(source) {
  const out = [];
  const lines = String(source).replace(/\r\n/g, "\n").split("\n");
  let para = [];
  const flush = () => {
    if (para.length) out.push({ type: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const code = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${fence[1]}\\s*$`).test(lines[i])) code.push(lines[i++]);
      out.push({ type: "code", lang: fence[2], text: code.join("\n") });
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push({ type: "h", level: heading[1].length, text: heading[2] });
      continue;
    }
    const item = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = Boolean(item[2]);
      const lastBlock = out.at(-1);
      if (lastBlock?.type === "list" && lastBlock.ordered === ordered) lastBlock.items.push(item[3]);
      else out.push({ type: "list", ordered, items: [item[3]] });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

export function render(target, source) {
  const frag = document.createDocumentFragment();
  for (const b of blocks(source)) {
    if (b.type === "code") {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = b.text;
      if (b.lang) pre.dataset.lang = b.lang;
      pre.append(code);
      pre.tabIndex = 0;
      frag.append(pre);
    } else if (b.type === "h") {
      const h = document.createElement(`h${Math.min(6, b.level + 2)}`);
      inline(h, b.text);
      frag.append(h);
    } else if (b.type === "list") {
      const list = document.createElement(b.ordered ? "ol" : "ul");
      for (const text of b.items) {
        const li = document.createElement("li");
        inline(li, text);
        list.append(li);
      }
      frag.append(list);
    } else {
      const p = document.createElement("p");
      inline(p, b.text);
      frag.append(p);
    }
  }
  target.replaceChildren(frag);
}
