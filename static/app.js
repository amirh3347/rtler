(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const LS_KEY = 'rtler.state';
  // rtler.py only serves localhost; anywhere else this is the static online version, with no API.
  const HAS_SERVER = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
  const LTR_CHAR = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
  const DIRS = ['smart', 'rtl', 'ltr'];
  const VIEWS = ['edit', 'split', 'preview'];
  const FONTS = {
    vazir: '"Vazirmatn", "Noto Sans Arabic", "Noto Sans", system-ui, sans-serif',
    noto: '"Noto Sans Arabic", "Noto Sans", system-ui, sans-serif',
    system: 'system-ui, sans-serif',
  };
  const HISTORY_MAX = 25;
  const HISTORY_CHARS = 2_000_000;
  const SNAP_EVERY = 90_000;
  const SKIP_TEXT = 'pre, code, .math, .math-block, .katex, .mermaid-box, .copy-code, .lang';

  const el = {
    tabs: $('#tabs'), editor: $('#editor'), preview: $('#preview'), previewPane: $('#previewPane'),
    workspace: $('#workspace'), toolbar: $('#toolbar'), stats: $('#stats'), menu: $('#menu'),
    toasts: $('#toasts'), themeBtn: $('#themeBtn'), help: $('#help'), divider: $('#divider'),
    palette: $('#palette'), paletteInput: $('#paletteInput'), paletteList: $('#paletteList'),
    history: $('#history'), historyList: $('#historyList'), historyView: $('#historyView'),
    settings: $('#settings'), syncBtn: $('#syncBtn'), clipBtn: $('#clipBtn'),
  };

  let state = {
    tabs: [],
    activeId: null,
    theme: document.documentElement.dataset.theme || 'dark',
    fontSize: 16,
    split: 50,
    defaults: { format: 'md', dir: 'smart', view: 'split' },
    font: 'vazir',
    lineHeight: '1.85',
    width: '980px',
    digits: 'keep',
    syncScroll: true,
    autoCapture: false,
    captureAll: false,
    savedAt: 0,
  };
  const scrollPos = new Map();
  let serverOk = true;

  // ---------------------------------------------------------------- utils
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const active = () => state.tabs.find((t) => t.id === state.activeId) || state.tabs[0];
  const faNum = (n) => n.toLocaleString('fa-IR');
  const countNl = (s, from = 0, to = s.length) => { let n = 0; for (let i = from; i < to; i++) if (s.charCodeAt(i) === 10) n++; return n; };
  const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Same-length normalisation, so match indexes stay valid in the original text.
  const norm = (s) => s.toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');

  function debounce(fn, ms) {
    let t;
    const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    d.flush = (...a) => { clearTimeout(t); fn(...a); };
    return d;
  }

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  /** Decide a paragraph's direction by the share of RTL vs LTR words, not just the first letter. */
  function detectDir(text) {
    let rtl = 0, ltr = 0;
    for (const w of text.replace(/https?:\/\/\S+/g, ' ').split(/\s+/)) {
      if (RTL_CHAR.test(w)) rtl++;
      else if (LTR_CHAR.test(w)) ltr++;
    }
    if (!rtl && !ltr) return null;
    return rtl / (rtl + ltr) >= 0.35 ? 'rtl' : 'ltr';
  }

  function textNodes(root, skip = SKIP_TEXT) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (walker.nextNode()) out.push(walker.currentNode);
    return out;
  }

  /** Text of an element, skipping code/math and anything owned by a nested `stop` element. */
  function textOf(node, stop) {
    let s = '';
    for (const n of textNodes(node)) {
      if (stop && n.parentElement.closest(stop) !== node) continue;
      s += n.nodeValue + ' ';
    }
    return s;
  }

  function autoTitle(content) {
    const line = (content || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
    const clean = line.replace(/^[#>*\-+\d.)\s`|]+/, '').replace(/[*_`~]/g, '').trim();
    return clean.length > 28 ? clean.slice(0, 28) + '…' : clean;
  }
  const tabTitle = (t) => t.title || autoTitle(t.content) || 'تب خالی';

  function relTime(at) {
    const rtf = new Intl.RelativeTimeFormat('fa', { numeric: 'auto' });
    const s = Math.round((at - Date.now()) / 1000);
    if (s > -60) return 'همین الان';
    if (s > -3600) return rtf.format(Math.round(s / 60), 'minute');
    if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour');
    return rtf.format(Math.round(s / 86400), 'day');
  }

  // ---------------------------------------------------------------- text tools
  const stripAnsi = (s) => s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][A-Z0-9]/g, '');

  /** Remove terminal artifacts: ANSI codes, box borders, bullet markers, common indent, trailing spaces. */
  function cleanText(text) {
    let lines = stripAnsi(text).replace(/\r\n?/g, '\n').split('\n')
      .filter((l) => !/^\s*[╭╰┌└][─━]+[╮╯┐┘]\s*$/.test(l))
      .map((l) => l.replace(/^\s*[│┃] ?(.*?) ?[│┃]\s*$/, '$1'))
      // swap the marker for spaces so its continuation lines still share the same indent
      .map((l) => l.replace(/^(\s*)[⏺●⎿]\s?/, (m, sp) => sp + ' '.repeat(m.length - sp.length)).replace(/\s+$/, ''));
    const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
    const common = indents.length ? Math.min(...indents) : 0;
    if (common) lines = lines.map((l) => l.slice(common));
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  /** Join lines the terminal broke at its width; leaves lists, headings, tables, quotes and code alone. */
  function unwrapLines(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const isFence = (l) => /^\s*(```|~~~)/.test(l);
    const startsBlock = (l) => /^\s*([-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||(-{3,}|\*{3,}|_{3,})\s*$)/.test(l);
    let inCode = false, width = 0;
    for (const l of lines) {
      if (isFence(l)) inCode = !inCode;
      else if (!inCode) width = Math.max(width, [...l].length);
    }
    if (width < 30) return text;
    const out = [];
    let prevLen = 0, prevJoinable = false;
    inCode = false;
    for (const l of lines) {
      if (isFence(l)) { inCode = !inCode; out.push(l); prevJoinable = false; continue; }
      const len = [...l].length;
      if (!inCode && prevJoinable && l.trim() && !startsBlock(l) && prevLen >= width * 0.6) {
        out[out.length - 1] = out.at(-1).replace(/\s+$/, '') + ' ' + l.trim();
      } else {
        out.push(l);
      }
      prevLen = len;
      prevJoinable = !inCode && !!l.trim() && !/^\s*(#{1,6}\s|\|)/.test(l) && !/ {2}$/.test(l);
    }
    return out.join('\n');
  }

  function looksLikeMarkdown(s) {
    return /^(#{1,6} |\s*[-*+] |\s*\d+[.)] |```|>\s|\|.*\|)/m.test(s) || /\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)/.test(s);
  }

  // ---------------------------------------------------------------- persistence
  async function load() {
    let server = null, local = null;
    if (HAS_SERVER) {
      try {
        const r = await fetch('api/state', { cache: 'no-store' });
        if (r.ok) server = await r.json();
      } catch { serverOk = false; }
    }
    try { local = JSON.parse(localStorage.getItem(LS_KEY)); } catch { /* ignore */ }
    const pick = [server, local].filter((s) => s && Array.isArray(s.tabs) && s.tabs.length)
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0];
    if (pick) state = { ...state, ...pick, defaults: { ...state.defaults, ...(pick.defaults || {}) } };
    if (!state.tabs.length) newTab({ focus: false });
    if (!active()) state.activeId = state.tabs[0].id;
  }

  function persistLocal() {
    try { localStorage.setItem('rtler.theme', state.theme); } catch { /* ignore */ }
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* full or blocked; server copy still exists */ }
  }

  async function persistServer(keepalive = false) {
    if (!HAS_SERVER) return;
    try {
      const r = await fetch('api/state', {
        method: 'PUT', keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state),
      });
      if (!r.ok) throw new Error(r.status);
      if (!serverOk) toast('اتصال به سرور برقرار شد ✓');
      serverOk = true;
    } catch {
      if (serverOk) toast('سرور در دسترس نیست — فعلاً فقط در مرورگر ذخیره می‌شه');
      serverOk = false;
    }
  }

  const save = debounce(() => {
    state.savedAt = Date.now();
    persistLocal();
    persistServer();
  }, 350);

  window.addEventListener('pagehide', () => {
    state.savedAt = Date.now();
    persistLocal();
    persistServer(true);
  });

  // ---------------------------------------------------------------- version history
  function snapshot(t, content) {
    if (!content || !content.trim()) return;
    const h = (t.history ||= []);
    if (h.length && h.at(-1).content === content) return;
    h.push({ at: Date.now(), content });
    let total = h.reduce((n, v) => n + v.content.length, 0);
    while (h.length > HISTORY_MAX || (total > HISTORY_CHARS && h.length > 1)) total -= h.shift().content.length;
  }

  let historySel = null;
  function openHistory() {
    const t = active();
    const list = (t.history || []).slice().reverse();
    historySel = null;
    el.historyList.textContent = '';
    el.historyView.textContent = list.length
      ? 'یه نسخه رو از لیست انتخاب کن.'
      : 'هنوز نسخه‌ای ذخیره نشده. نسخه‌ها هر چند دقیقه موقع ویرایش، و قبل از پاک کردن، تمیزکاری، پیست یا بازگردانی ذخیره میشن.';
    $('#historyRestore').disabled = $('#historyCopy').disabled = true;
    for (const v of list) {
      const b = document.createElement('button');
      b.textContent = `${relTime(v.at)} · ${faNum(v.content.length)} کاراکتر`;
      b.title = new Date(v.at).toLocaleString('fa-IR');
      const small = document.createElement('small');
      small.textContent = autoTitle(v.content);
      b.append(small);
      b.onclick = () => {
        historySel = v;
        el.historyList.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
        el.historyView.textContent = v.content;
        $('#historyRestore').disabled = $('#historyCopy').disabled = false;
      };
      el.historyList.append(b);
    }
    el.history.showModal();
  }

  // ---------------------------------------------------------------- tabs
  function newTab({ content = '', title = '', format, key = '', focus = true } = {}) {
    const d = state.defaults;
    const tab = {
      id: uid(), title, content,
      format: format || (content && !looksLikeMarkdown(content) ? 'text' : d.format),
      dir: d.dir, view: d.view, created: Date.now(),
    };
    if (key) tab.key = key;
    const i = state.tabs.findIndex((t) => t.id === state.activeId);
    const afterPinned = state.tabs.findLastIndex((t) => t.pinned) + 1;
    state.tabs.splice(Math.max(i + 1 || state.tabs.length, afterPinned), 0, tab);
    if (focus) activate(tab.id);
    save();
    return tab;
  }

  function activate(id) {
    const cur = active();
    if (cur) scrollPos.set(cur.id, [el.previewPane.scrollTop, el.editor.scrollTop]);
    state.activeId = id;
    renderAll();
    const [p, e] = scrollPos.get(id) || [0, 0];
    el.previewPane.scrollTop = p;
    el.editor.scrollTop = e;
    el.tabs.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    save();
  }

  function deleteTabs(ids) {
    const removed = [];
    state.tabs.forEach((t, index) => { if (ids.includes(t.id)) removed.push({ tab: t, index }); });
    if (!removed.length) return;
    const activeIdx = state.tabs.findIndex((t) => t.id === state.activeId);
    state.tabs = state.tabs.filter((t) => !ids.includes(t.id));
    const placeholder = state.tabs.length ? null : newTab({ focus: false });
    if (!active() || ids.includes(state.activeId)) {
      state.activeId = state.tabs[Math.min(Math.max(activeIdx - 1, 0), state.tabs.length - 1)].id;
    }
    renderAll();
    save();
    const label = removed.length === 1 ? `«${tabTitle(removed[0].tab)}» حذف شد` : `${faNum(removed.length)} تب حذف شد`;
    toast(label, 'برگرداندن', () => {
      // drop the placeholder tab we may have created if it is still untouched
      if (placeholder && !placeholder.content && !placeholder.title) {
        state.tabs = state.tabs.filter((t) => t !== placeholder);
      }
      for (const { tab, index } of removed) state.tabs.splice(Math.min(index, state.tabs.length), 0, tab);
      state.activeId = removed[0].tab.id;
      renderAll();
      save();
    });
  }

  /** Close from the × button, middle click or Alt+W: pinned tabs are protected. */
  function closeTab(id) {
    const t = state.tabs.find((x) => x.id === id);
    if (t?.pinned) return toast('این تب سنجاق شده — برای حذف، اول سنجاقش رو بردار (کلیک راست)');
    deleteTabs([id]);
  }

  function togglePin(id) {
    const t = state.tabs.find((x) => x.id === id);
    t.pinned = !t.pinned;
    state.tabs = state.tabs.filter((x) => x !== t);
    state.tabs.splice(state.tabs.findLastIndex((x) => x.pinned) + 1, 0, t);
    renderTabs();
    save();
    toast(t.pinned ? 'تب سنجاق شد 📌' : 'سنجاق برداشته شد');
  }

  function renameTab(id) {
    const node = el.tabs.querySelector(`[data-id="${id}"] .title`);
    const tab = state.tabs.find((t) => t.id === id);
    if (!node || !tab) return;
    node.contentEditable = 'true';
    node.textContent = tab.title || autoTitle(tab.content);
    node.focus();
    document.getSelection().selectAllChildren(node);
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      if (commit) tab.title = node.textContent.replace(/\s+/g, ' ').trim();
      node.contentEditable = 'false';
      renderTabs();
      save();
    };
    node.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') finish(false);
      e.stopPropagation();
    };
    node.onblur = () => finish(true);
  }

  function duplicateTab(id) {
    const t = state.tabs.find((x) => x.id === id);
    state.activeId = id;
    const copy = newTab({ content: t.content, title: t.title ? t.title + ' (کپی)' : '', format: t.format });
    copy.dir = t.dir;
    copy.view = t.view;
    renderAll();
  }

  // ---------------------------------------------------------------- render: chrome
  function renderTabs() {
    el.tabs.textContent = '';
    state.tabs.forEach((t, i) => {
      const node = document.createElement('div');
      node.className = 'tab' + (t.id === state.activeId ? ' active' : '') + (t.pinned ? ' pinned' : '');
      node.dataset.id = t.id;
      node.draggable = true;
      node.setAttribute('role', 'tab');
      node.title = tabTitle(t) + (i < 9 ? `  (Alt+${i + 1})` : '');
      if (t.pinned) {
        const pin = document.createElement('span');
        pin.className = 'pin';
        pin.textContent = '📌';
        node.append(pin);
      }
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = tabTitle(t);
      node.append(title);
      if (!t.pinned) {
        const close = document.createElement('button');
        close.className = 'close';
        close.textContent = '×';
        close.title = 'حذف تب (Alt+W)';
        close.onclick = (e) => { e.stopPropagation(); closeTab(t.id); };
        node.append(close);
      }
      node.onclick = () => { if (t.id !== state.activeId) activate(t.id); };
      node.ondblclick = () => { if (!title.isContentEditable) renameTab(t.id); };
      node.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } };
      node.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); };
      node.oncontextmenu = (e) => { e.preventDefault(); openTabMenu(t.id, e.clientX, e.clientY); };
      node.ondragstart = (e) => {
        if (title.isContentEditable) return e.preventDefault();
        e.dataTransfer.setData('application/x-rtler-tab', t.id);
        e.dataTransfer.effectAllowed = 'move';
      };
      node.ondragover = (e) => {
        if (!e.dataTransfer.types.includes('application/x-rtler-tab')) return;
        e.preventDefault();
        node.classList.add('drag-over');
      };
      node.ondragleave = () => node.classList.remove('drag-over');
      node.ondrop = (e) => {
        node.classList.remove('drag-over');
        const from = e.dataTransfer.getData('application/x-rtler-tab');
        if (!from || from === t.id) return;
        e.preventDefault();
        e.stopPropagation();
        const fromIdx = state.tabs.findIndex((x) => x.id === from);
        const [moving] = state.tabs.splice(fromIdx, 1);
        const toIdx = state.tabs.findIndex((x) => x.id === t.id);
        state.tabs.splice(fromIdx <= toIdx ? toIdx + 1 : toIdx, 0, moving);
        renderTabs();
        save();
      };
      el.tabs.append(node);
    });
  }

  function renderToolbar() {
    const t = active();
    for (const seg of el.toolbar.querySelectorAll('.seg')) {
      for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', t[seg.dataset.key] === b.dataset.val);
    }
    el.workspace.dataset.view = t.view;
    const root = document.documentElement.style;
    root.setProperty('--fs', state.fontSize + 'px');
    root.setProperty('--font', FONTS[state.font] || FONTS.vazir);
    root.setProperty('--lh', state.lineHeight);
    root.setProperty('--maxw', state.width);
    const isDark = state.theme === 'dark';
    document.documentElement.dataset.theme = state.theme;
    $('#hljs-dark').disabled = !isDark;
    $('#hljs-light').disabled = isDark;
    el.themeBtn.textContent = isDark ? '☀' : '☾';
    el.syncBtn.classList.toggle('on', state.syncScroll);
    el.syncBtn.hidden = t.view !== 'split';
    el.clipBtn.classList.toggle('on', state.autoCapture);
    el.workspace.querySelector('.editor-pane').style.flexBasis = state.split + '%';
    el.previewPane.style.flexBasis = (100 - state.split) + '%';
    invalidateAnchors();
  }

  function renderEditor() {
    const t = active();
    if (el.editor.value !== t.content) el.editor.value = t.content;
    el.editor.dir = t.dir === 'smart' ? 'auto' : t.dir;
  }

  function renderStats() {
    const s = active().content;
    const words = (s.match(/\S+/g) || []).length;
    const lines = s ? s.split('\n').length : 0;
    el.stats.textContent = `${faNum(s.length)} کاراکتر · ${faNum(words)} کلمه · ${faNum(lines)} خط`;
  }

  // ---------------------------------------------------------------- render: preview
  function renderPreview() {
    const t = active();
    const root = el.preview;
    root.textContent = '';
    root.className = 'preview' + (t.format === 'text' ? ' plain' : ' markdown');
    invalidateAnchors();
    if (!t.content.trim()) {
      root.removeAttribute('dir');
      root.innerHTML = '<div class="empty">متن رو با <kbd>Ctrl</kbd>+<kbd>V</kbd> هر جای صفحه پیست کن<br>'
        + 'یا یه فایل رو بکش و اینجا رها کن<br><small>Paste anywhere · Drop a file</small></div>';
      return;
    }
    const content = stripAnsi(t.content); // keeps line breaks, so source line numbers still match
    const docDir = t.dir === 'smart' ? (detectDir(content) || 'rtl') : t.dir;
    root.dir = docDir;
    if (t.format === 'text') renderPlain(root, content, t.dir, docDir);
    else renderMarkdown(root, content, t.dir);
    convertDigits(root);
  }

  function renderPlain(root, content, mode, docDir) {
    let last = docDir;
    const frag = document.createDocumentFragment();
    content.split('\n').forEach((line, i) => {
      const d = document.createElement('div');
      d.className = 'line';
      d.dataset.line = i;
      d.textContent = line;
      if (mode === 'smart') last = detectDir(line) || last;
      d.dir = mode === 'smart' ? last : mode;
      frag.append(d);
    });
    root.append(frag);
  }

  function renderMarkdown(root, content, mode) {
    // Render each top-level block separately so it can carry its source line (used by scroll sync).
    const tokens = marked.lexer(content);
    let pos = 0, line = 0, html = '';
    for (const tok of tokens) {
      const at = content.indexOf(tok.raw, pos);
      if (at >= 0) { line += countNl(content, pos, at); pos = at; }
      const start = line;
      line += countNl(tok.raw);
      pos += tok.raw.length;
      if (tok.type === 'space') continue;
      html += `<div class="blk" data-line="${start}">${marked.parser([tok])}</div>`;
    }
    root.innerHTML = DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });

    // A paragraph with hard line breaks may mix languages line by line: give each line its own box.
    for (const p of root.querySelectorAll('p, li, td, th')) {
      if (!p.querySelector(':scope > br')) continue;
      const parts = [[]];
      for (const n of [...p.childNodes]) {
        if (n.nodeName === 'BR') parts.push([]);
        else if (n.nodeName === 'UL' || n.nodeName === 'OL' || n.nodeName === 'P') parts.push([n], []);
        else parts.at(-1).push(n);
      }
      p.textContent = '';
      for (const part of parts) {
        if (!part.length) continue;
        if (part.length === 1 && /^(UL|OL|P)$/.test(part[0].nodeName)) { p.append(part[0]); continue; }
        const s = document.createElement('span');
        s.className = 'ln';
        s.style.display = 'block';
        s.append(...part);
        p.append(s);
      }
    }

    const pick = (txt) => (mode === 'smart' ? detectDir(txt) : mode);
    for (const b of root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, blockquote, dt, dd, summary, td, th, span.ln')) {
      const d = pick(textOf(b));
      if (d) b.dir = d;
    }
    for (const li of root.querySelectorAll('li')) {
      const d = pick(textOf(li, 'li'));
      if (d) li.dir = d;
    }
    for (const list of root.querySelectorAll('ul, ol')) {
      const d = pick(textOf(list));
      if (d) list.dir = d;
      const items = [...list.children].filter((c) => c.tagName === 'LI');
      if (items.some((li) => li.dir && li.dir !== list.dir)) list.classList.add('mixed');
    }
    for (const table of root.querySelectorAll('table')) {
      const d = pick(textOf(table));
      if (d) table.dir = d;
    }
    for (const c of root.querySelectorAll(':not(pre) > code')) c.dir = detectDir(c.textContent) || 'ltr';
    for (const a of root.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }

    for (const m of root.querySelectorAll('.math, .math-block')) {
      try {
        katex.render(m.dataset.tex, m, { displayMode: m.classList.contains('math-block') || m.dataset.display === '1', throwOnError: false });
      } catch (e) {
        m.classList.add('math-error');
        m.textContent = m.dataset.tex;
      }
    }

    for (const pre of root.querySelectorAll('pre')) {
      pre.dir = 'ltr';
      const code = pre.querySelector('code');
      const lang = code && [...code.classList].find((c) => c.startsWith('language-'))?.slice(9);
      if (lang === 'mermaid') {
        const box = document.createElement('div');
        box.className = 'mermaid-box pending';
        box.dataset.src = code.textContent;
        box.textContent = 'در حال رسم نمودار…';
        pre.replaceWith(box);
        continue;
      }
      if (code && window.hljs) {
        try {
          if (lang && hljs.getLanguage(lang)) hljs.highlightElement(code);
          else if (!lang && code.textContent.length < 20000) hljs.highlightElement(code);
        } catch { /* leave unhighlighted */ }
      }
      if (lang) {
        const tag = document.createElement('span');
        tag.className = 'lang';
        tag.textContent = lang;
        pre.append(tag);
      }
      const btn = document.createElement('button');
      btn.className = 'copy-code';
      btn.textContent = 'کپی';
      btn.onclick = () => copyText((code || pre).textContent, btn);
      pre.append(btn);
    }
    renderMermaid(root);
  }

  /** Persian digits inside RTL text, or Latin digits everywhere, depending on the setting. */
  function convertDigits(root) {
    if (state.digits === 'fa') {
      for (const n of textNodes(root)) {
        if (n.parentElement.closest('[dir]')?.dir !== 'rtl') continue;
        n.nodeValue = n.nodeValue.replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
      }
    } else if (state.digits === 'en') {
      for (const n of textNodes(root)) {
        n.nodeValue = n.nodeValue.replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660);
      }
    }
  }

  // Mermaid is ~3MB, so it is only loaded when a diagram appears. Rendered SVGs are cached.
  const mermaidCache = new Map();
  let mermaidLib = null, mermaidTheme = null, mermaidSeq = 0;
  const loadMermaid = () => (mermaidLib ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/mermaid.min.js';
    s.onload = () => res(window.mermaid);
    s.onerror = rej;
    document.head.append(s);
  }));

  function fillMermaid(box, res) {
    box.classList.remove('pending');
    if (res.svg) { box.innerHTML = res.svg; return; }
    box.textContent = '';
    const err = document.createElement('div');
    err.className = 'err';
    err.textContent = 'Mermaid: ' + res.err;
    const pre = document.createElement('pre');
    pre.textContent = box.dataset.src;
    box.append(err, pre);
  }

  async function renderMermaid(root) {
    const boxes = [...root.querySelectorAll('.mermaid-box')];
    if (!boxes.length) return;
    const theme = state.theme;
    const pending = [];
    for (const box of boxes) {
      const key = theme + '\n' + box.dataset.src;
      if (mermaidCache.has(key)) fillMermaid(box, mermaidCache.get(key));
      else pending.push([box, key]);
    }
    if (!pending.length) return;
    let mermaid;
    try { mermaid = await loadMermaid(); } catch {
      pending.forEach(([box]) => fillMermaid(box, { err: 'could not load mermaid' }));
      return;
    }
    if (mermaidTheme !== theme) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'dark' ? 'dark' : 'default', fontFamily: 'Vazirmatn, sans-serif' });
      mermaidTheme = theme;
    }
    for (const [box, key] of pending) {
      let res = mermaidCache.get(key);
      if (!res) {
        const id = 'mmd-' + ++mermaidSeq;
        try { res = { svg: (await mermaid.render(id, box.dataset.src)).svg }; } catch (e) {
          res = { err: String(e?.message || e).split('\n')[0] };
          document.getElementById('d' + id)?.remove();
        }
        if (mermaidCache.size > 60) mermaidCache.delete(mermaidCache.keys().next().value);
        mermaidCache.set(key, res);
      }
      if (box.isConnected) fillMermaid(box, res);
    }
    invalidateAnchors();
  }

  const renderPreviewSoon = debounce(() => {
    renderPreview();
    scheduleSync('editor');
  }, 120);

  function renderAll() {
    renderTabs();
    renderToolbar();
    renderEditor();
    renderPreview();
    renderStats();
  }

  // ---------------------------------------------------------------- math in markdown
  marked.use({
    gfm: true,
    breaks: true,
    extensions: [
      {
        name: 'mathBlock',
        level: 'block',
        start: (src) => src.match(/^ {0,3}(\$\$|\\\[)/m)?.index,
        tokenizer(src) {
          const m = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(src);
          if (m) return { type: 'mathBlock', raw: m[0], text: (m[1] ?? m[2]).trim() };
        },
        renderer: (tok) => `<div class="math-block" data-tex="${escAttr(tok.text)}"></div>\n`,
      },
      {
        name: 'mathInline',
        level: 'inline',
        start: (src) => { const i = src.search(/\$|\\\(/); return i < 0 ? undefined : i; },
        tokenizer(src) {
          let m = /^\$\$([^$]+?)\$\$/.exec(src);
          if (m) return { type: 'mathInline', raw: m[0], text: m[1].trim(), display: true };
          m = /^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<![\s\\])\$(?!\d)/.exec(src) || /^\\\(([\s\S]+?)\\\)/.exec(src);
          if (m) return { type: 'mathInline', raw: m[0], text: m[1].trim(), display: false };
        },
        renderer: (tok) => `<span class="math" data-tex="${escAttr(tok.text)}"${tok.display ? ' data-display="1"' : ''}></span>`,
      },
    ],
  });

  // ---------------------------------------------------------------- scroll sync
  // Each rendered block knows its source line; we measure where that line sits in the textarea
  // (via a hidden mirror) and where the block sits in the preview, then interpolate between them.
  let mirror = null, topsCache = { key: '', content: null, tops: [] }, anchorCache = null;
  const invalidateAnchors = () => { anchorCache = null; };

  function editorLineTops() {
    const ta = el.editor;
    const content = ta.value;
    const key = `${ta.clientWidth}|${state.fontSize}|${state.font}|${ta.dir}`;
    if (topsCache.key === key && topsCache.content === content) return topsCache.tops;
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.className = 'editor-mirror';
      document.body.append(mirror);
    }
    const cs = getComputedStyle(ta);
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize',
      'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'direction', 'wordBreak', 'overflowWrap']) {
      mirror.style[p] = cs[p];
    }
    mirror.style.boxSizing = 'border-box';
    mirror.style.width = ta.clientWidth + 'px';
    const frag = document.createDocumentFragment();
    for (const line of content.split('\n')) {
      const d = document.createElement('div');
      d.textContent = line || '​';
      frag.append(d);
    }
    mirror.replaceChildren(frag);
    const tops = Array.from(mirror.children, (c) => c.offsetTop);
    mirror.replaceChildren();
    topsCache = { key, content, tops };
    return tops;
  }

  function getAnchors() {
    if (anchorCache) return anchorCache;
    const tops = editorLineTops();
    const pane = el.previewPane;
    const base = pane.getBoundingClientRect().top - pane.scrollTop;
    const edMax = el.editor.scrollHeight - el.editor.clientHeight;
    const pvMax = pane.scrollHeight - pane.clientHeight;
    const A = [[0, 0]];
    for (const b of el.preview.querySelectorAll('[data-line]')) {
      const ey = tops[+b.dataset.line];
      if (ey == null) continue;
      const py = b.getBoundingClientRect().top - base;
      const last = A.at(-1);
      if (ey > last[0] && py > last[1] && ey < edMax && py < pvMax) A.push([ey, py]);
    }
    if (edMax > 0 && pvMax > 0) A.push([edMax, pvMax]);
    return (anchorCache = A);
  }

  function interp(y, A, from, to) {
    let i = 0;
    while (i < A.length - 2 && A[i + 1][from] <= y) i++;
    const a = A[i], b = A[i + 1];
    if (!b || b[from] === a[from]) return a[to] + (y - a[from]);
    return a[to] + ((y - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  }

  let syncSrc = null, syncRaf = 0, lockOwner = null, lockUntil = 0;
  function scheduleSync(src) {
    if (!state.syncScroll || active().view !== 'split') return;
    if (lockOwner && lockOwner !== src && performance.now() < lockUntil) return;
    syncSrc = src;
    if (!syncRaf) syncRaf = requestAnimationFrame(doSync);
  }
  function doSync() {
    syncRaf = 0;
    lockOwner = syncSrc;
    lockUntil = performance.now() + 150;
    const A = getAnchors();
    if (A.length < 2) return;
    if (syncSrc === 'editor') el.previewPane.scrollTop = interp(el.editor.scrollTop, A, 0, 1);
    else el.editor.scrollTop = interp(el.previewPane.scrollTop, A, 1, 0);
  }

  /** Bring a source line into view in whichever panes are visible. */
  function revealLine(line) {
    const t = active();
    if (t.view !== 'edit') {
      const blocks = [...el.preview.querySelectorAll('[data-line]')];
      const b = blocks.find((x) => +x.dataset.line >= line) || blocks.at(-1);
      if (b) {
        lockOwner = 'reveal';
        lockUntil = performance.now() + 300;
        el.previewPane.scrollTop = b.getBoundingClientRect().top - el.previewPane.getBoundingClientRect().top + el.previewPane.scrollTop - 12;
      }
    }
    if (t.view !== 'preview') el.editor.scrollTop = (editorLineTops()[line] ?? 0) - 12;
  }

  // ---------------------------------------------------------------- search
  let palItems = [], palSel = 0;

  function openPalette() {
    el.paletteInput.value = '';
    renderPalette();
    el.palette.showModal();
    el.paletteInput.focus();
  }

  function renderPalette() {
    const q = el.paletteInput.value.trim();
    const nq = norm(q);
    palItems = [];
    for (const t of state.tabs) {
      if (!nq) { palItems.push({ t, idx: -1, count: 0 }); continue; }
      const titleHit = norm(tabTitle(t)).includes(nq);
      const nc = norm(t.content);
      const idx = nc.indexOf(nq);
      let count = 0;
      for (let i = idx; i >= 0; i = nc.indexOf(nq, i + nq.length)) count++;
      if (titleHit || idx >= 0) palItems.push({ t, idx, count, titleHit });
    }
    if (nq) palItems.sort((a, b) => (b.titleHit - a.titleHit) || (b.count - a.count));
    palSel = 0;
    el.paletteList.textContent = '';
    if (!palItems.length) {
      el.paletteList.innerHTML = '<div class="palette-empty">چیزی پیدا نشد</div>';
      return;
    }
    palItems.forEach((it, i) => {
      const b = document.createElement('button');
      b.className = 'palette-item' + (i === 0 ? ' sel' : '');
      const title = document.createElement('span');
      title.className = 't';
      title.textContent = (it.t.pinned ? '📌 ' : '') + tabTitle(it.t);
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = [it.t.id === state.activeId ? 'تب فعلی' : '', it.count ? `${faNum(it.count)} مورد` : ''].filter(Boolean).join(' · ');
      b.append(title, meta);
      if (it.idx >= 0) {
        const snip = document.createElement('div');
        snip.className = 'snip';
        const c = it.t.content, s = Math.max(0, it.idx - 40);
        const mark = document.createElement('mark');
        mark.textContent = c.slice(it.idx, it.idx + q.length);
        snip.append((s ? '…' : '') + c.slice(s, it.idx).replace(/\s+/g, ' '), mark, c.slice(it.idx + q.length, it.idx + q.length + 90).replace(/\s+/g, ' '));
        b.append(snip);
      }
      b.onclick = () => choosePalette(i);
      b.onmousemove = () => selectPalette(i);
      el.paletteList.append(b);
    });
  }

  function selectPalette(i) {
    palSel = (i + palItems.length) % palItems.length;
    el.paletteList.querySelectorAll('.palette-item').forEach((b, j) => b.classList.toggle('sel', j === palSel));
    el.paletteList.children[palSel]?.scrollIntoView({ block: 'nearest' });
  }

  function choosePalette(i) {
    const it = palItems[i];
    if (!it) return;
    const q = el.paletteInput.value.trim();
    el.palette.close();
    if (it.t.id !== state.activeId) activate(it.t.id);
    if (q && it.idx >= 0) revealMatch(q, it.idx);
  }

  function revealMatch(q, idx) {
    const t = active();
    if (t.view === 'edit') {
      el.editor.focus();
      el.editor.setSelectionRange(idx, idx + q.length);
      revealLine(countNl(t.content, 0, idx));
      return;
    }
    const nq = norm(q);
    const hits = [];
    for (const n of textNodes(el.preview, 'pre, .copy-code, .lang, .katex, .mermaid-box')) {
      const text = n.nodeValue, nt = norm(text);
      let i = nt.indexOf(nq);
      if (i < 0) continue;
      const frag = document.createDocumentFragment();
      let last = 0;
      for (; i >= 0; i = nt.indexOf(nq, last)) {
        frag.append(text.slice(last, i));
        const m = document.createElement('mark');
        m.className = 'hit';
        m.textContent = text.slice(i, i + nq.length);
        frag.append(m);
        hits.push(m);
        last = i + nq.length;
      }
      frag.append(text.slice(last));
      n.replaceWith(frag);
    }
    if (hits.length) {
      hits[0].classList.add('current');
      lockOwner = 'reveal';
      lockUntil = performance.now() + 300;
      hits[0].scrollIntoView({ block: 'center' });
    } else {
      revealLine(countNl(t.content, 0, idx));
    }
  }

  // ---------------------------------------------------------------- content actions
  function setContent(newContent, undoLabel) {
    const t = active();
    const old = t.content;
    if (old === newContent) return false;
    snapshot(t, old);
    t.content = newContent;
    renderAll();
    save();
    if (undoLabel && old) {
      toast(undoLabel, 'برگرداندن', () => {
        t.content = old;
        if (state.activeId !== t.id) activate(t.id); else renderAll();
        save();
      });
    }
    return true;
  }

  function receiveText(text, { title = '', format = '', key = '', append = false } = {}) {
    const clean = stripAnsi(text).replace(/\r\n?/g, '\n');
    if (key) {
      const tab = state.tabs.find((t) => t.key === key);
      if (tab) {
        const head = append && tab.content.trim() ? tab.content.replace(/\s+$/, '') + '\n\n---\n\n' : '';
        if (!append) snapshot(tab, tab.content);
        tab.content = head + clean;
        if (state.activeId === tab.id) renderAll(); else activate(tab.id);
        save();
        revealLine(head ? countNl(head) - 2 : 0);
        return tab;
      }
    }
    const t = active();
    if (!t.content.trim() && !t.title && !t.key) {
      t.content = clean;
      if (title) t.title = title;
      if (key) t.key = key;
      if (format) t.format = format;
      else if (!looksLikeMarkdown(clean) && state.defaults.format === 'md') t.format = 'text';
      renderAll();
      save();
      return t;
    }
    return newTab({ content: clean, title, format, key });
  }

  // ---------------------------------------------------------------- clipboard
  let lastClip = '';
  try { lastClip = localStorage.getItem('rtler.lastClip') || ''; } catch { /* ignore */ }
  function rememberClip(text) {
    lastClip = hash(text);
    try { localStorage.setItem('rtler.lastClip', lastClip); } catch { /* ignore */ }
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      rememberClip(text);
      if (btn) { const o = btn.textContent; btn.textContent = '✓'; setTimeout(() => (btn.textContent = o), 1200); }
      else toast('کپی شد ✓');
    } catch { toast('کپی ناموفق بود'); }
  }

  async function copyRich() {
    const clone = el.preview.cloneNode(true);
    clone.querySelectorAll('.copy-code, .lang, .empty').forEach((n) => n.remove());
    const html = `<div dir="${clone.dir || 'rtl'}">${clone.innerHTML}</div>`;
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([clone.innerText], { type: 'text/plain' }),
      })]);
      rememberClip(clone.innerText);
      toast('HTML کپی شد ✓');
    } catch {
      const sel = document.getSelection();
      sel.selectAllChildren(el.preview);
      const ok = document.execCommand('copy');
      sel.removeAllRanges();
      toast(ok ? 'HTML کپی شد ✓' : 'کپی ناموفق بود');
    }
  }

  /** When the window regains focus, pick up whatever new text was copied elsewhere. */
  async function captureClipboard() {
    if (!state.autoCapture || document.visibilityState !== 'visible') return;
    let text;
    try { text = await navigator.clipboard.readText(); } catch { return; }
    if (!text || !text.trim() || hash(text) === lastClip) return;
    rememberClip(text);
    if (!state.captureAll && !RTL_CHAR.test(text)) return;
    if (state.tabs.some((t) => t.content === text)) return;
    receiveText(text);
    toast('متن جدید از کلیپ‌بورد اضافه شد 📥');
  }

  async function setAutoCapture(on) {
    if (on) {
      try {
        rememberClip((await navigator.clipboard.readText()) || '');
        toast(/Firefox/.test(navigator.userAgent)
          ? 'روشن شد. Firefox هر بار یه دکمه Paste نشون میده؛ توی Chrome یا حالت --app راحت‌تره.'
          : 'روشن شد: هر وقت به این پنجره برگردی، متن جدید کلیپ‌بورد اضافه میشه');
      } catch {
        toast('مرورگر اجازه خواندن کلیپ‌بورد رو نداد. توی Chrome یا حالت --app امتحان کن.');
        on = false;
      }
    }
    state.autoCapture = on;
    renderToolbar();
    syncSettingsForm();
    save();
  }

  // ---------------------------------------------------------------- misc actions
  function exportTab(t = active()) {
    const ext = t.format === 'md' ? 'md' : 'txt';
    const name = (tabTitle(t).replace(/[\\/:*?"<>|…]+/g, ' ').trim() || 'rtler') + '.' + ext;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([t.content], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function setOption(key, val) {
    const t = active();
    t[key] = val;
    state.defaults[key] = val;
    renderToolbar();
    renderEditor();
    renderPreview();
    save();
  }
  const cycle = (list, cur) => list[(list.indexOf(cur) + 1) % list.length];

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    renderToolbar();
    if (el.preview.querySelector('.mermaid-box')) renderPreview();
    persistLocal();
    save();
  }

  function toggleZen(on = !document.body.classList.contains('zen')) {
    document.body.classList.toggle('zen', on);
    invalidateAnchors();
    if (on) toast('حالت تمرکز — Esc یا Alt+Z برای خروج');
  }

  function syncSettingsForm() {
    for (const inp of el.settings.querySelectorAll('[data-pref]')) {
      const k = inp.dataset.pref;
      if (inp.type === 'checkbox') inp.checked = !!state[k];
      else inp.value = String(state[k]);
    }
    $('#fsValue').textContent = faNum(state.fontSize);
  }

  // ---------------------------------------------------------------- ui bits
  function toast(msg, actionLabel, action) {
    const n = document.createElement('div');
    n.className = 'toast';
    const span = document.createElement('span');
    span.textContent = msg;
    n.append(span);
    if (actionLabel) {
      const b = document.createElement('button');
      b.textContent = actionLabel;
      b.onclick = () => { n.remove(); action(); };
      n.append(b);
    }
    el.toasts.append(n);
    setTimeout(() => n.remove(), actionLabel ? 7000 : 2600);
  }

  function openMenu(items, x, y) {
    el.menu.textContent = '';
    for (const it of items) {
      if (!it) { el.menu.append(document.createElement('hr')); continue; }
      const b = document.createElement('button');
      b.textContent = it[0];
      if (it[2]) b.className = it[2];
      b.onclick = () => { closeMenu(); it[1](); };
      el.menu.append(b);
    }
    el.menu.hidden = false;
    const r = el.menu.getBoundingClientRect();
    el.menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    el.menu.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  }
  const closeMenu = () => { el.menu.hidden = true; };

  function openTabMenu(id, x, y) {
    const t = state.tabs.find((x) => x.id === id);
    openMenu([
      ['تغییر نام', () => renameTab(id)],
      [t.pinned ? 'برداشتن سنجاق' : '📌 سنجاق کردن', () => togglePin(id)],
      ['تکثیر', () => duplicateTab(id)],
      ['ذخیره به فایل', () => exportTab(t)],
      ['تاریخچه نسخه‌ها', () => { if (id !== state.activeId) activate(id); openHistory(); }],
      null,
      ['حذف بقیه تب‌ها (به جز سنجاق‌شده‌ها)', () => deleteTabs(state.tabs.filter((x) => x.id !== id && !x.pinned).map((x) => x.id)), 'danger'],
      ['حذف این تب', () => deleteTabs([id]), 'danger'],
    ], x, y);
  }

  function openMoreMenu() {
    const r = $('#moreBtn').getBoundingClientRect();
    openMenu([
      ['کپی به صورت HTML (برای Docs و ایمیل)', copyRich],
      ['تاریخچه نسخه‌ها (Alt+H)', openHistory],
      ['ذخیره به فایل', () => exportTab()],
      ['چاپ / ذخیره PDF', () => window.print()],
      ['حالت تمرکز (Alt+Z)', () => toggleZen(true)],
      null,
      ['پاک کردن محتوای این تب', () => setContent('', 'محتوا پاک شد'), 'danger'],
    ], r.left, r.bottom + 4);
  }

  // ---------------------------------------------------------------- events
  function bindEvents() {
    $('#addTab').onclick = () => { newTab(); el.editor.focus(); };
    el.themeBtn.onclick = toggleTheme;
    $('#helpBtn').onclick = () => el.help.showModal();
    $('#searchBtn').onclick = openPalette;
    $('#settingsBtn').onclick = () => { syncSettingsForm(); el.settings.showModal(); };
    el.clipBtn.onclick = () => setAutoCapture(!state.autoCapture);
    el.syncBtn.onclick = () => { state.syncScroll = !state.syncScroll; renderToolbar(); scheduleSync('editor'); save(); };
    $('#fontDown').onclick = () => { state.fontSize = Math.max(12, state.fontSize - 1); renderToolbar(); save(); };
    $('#fontUp').onclick = () => { state.fontSize = Math.min(28, state.fontSize + 1); renderToolbar(); save(); };
    $('#copyBtn').onclick = () => copyText(active().content);
    $('#moreBtn').onclick = (e) => { e.stopPropagation(); openMoreMenu(); };
    $('#cleanBtn').onclick = () => {
      if (!setContent(cleanText(active().content), 'تمیزکاری انجام شد')) toast('چیزی برای تمیزکاری نبود');
    };
    $('#unwrapBtn').onclick = () => {
      if (!setContent(unwrapLines(active().content), 'خطوط شکسته به هم چسبانده شدن')) toast('خط شکسته‌ای پیدا نشد');
    };
    $('#pasteBtn').onclick = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) setContent(stripAnsi(text), 'محتوا با کلیپ‌بورد جایگزین شد');
      } catch { toast('مرورگر اجازه خواندن کلیپ‌بورد نداد — از Ctrl+V استفاده کن'); }
    };

    for (const seg of el.toolbar.querySelectorAll('.seg')) {
      seg.onclick = (e) => {
        const b = e.target.closest('button');
        if (b) setOption(seg.dataset.key, b.dataset.val);
      };
    }

    // settings dialog
    el.settings.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-pref]');
      if (!inp) return;
      const k = inp.dataset.pref;
      let v = inp.type === 'checkbox' ? inp.checked : inp.value;
      if (k === 'autoCapture') return setAutoCapture(v);
      if (k === 'fontSize') v = +v;
      state[k] = v;
      syncSettingsForm();
      renderToolbar();
      renderPreview();
      save();
    });

    // history dialog
    $('#historyRestore').onclick = () => {
      if (!historySel) return;
      el.history.close();
      setContent(historySel.content, 'نسخه قبلی بازگردانی شد');
    };
    $('#historyCopy').onclick = () => historySel && copyText(historySel.content);

    // search palette
    el.paletteInput.addEventListener('input', renderPalette);
    el.paletteInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); selectPalette(palSel + 1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); selectPalette(palSel - 1); }
      if (e.key === 'Enter') { e.preventDefault(); choosePalette(palSel); }
    });
    el.palette.addEventListener('click', (e) => { if (e.target === el.palette) el.palette.close(); });

    el.editor.addEventListener('input', () => {
      const t = active();
      if (Date.now() - (t.lastSnap || 0) > SNAP_EVERY) { snapshot(t, t.content); t.lastSnap = Date.now(); }
      t.content = el.editor.value;
      renderPreviewSoon();
      renderStats();
      if (!t.title) {
        const node = el.tabs.querySelector('.tab.active .title');
        if (node) node.textContent = tabTitle(t);
      }
      save();
    });
    el.editor.addEventListener('paste', (e) => {
      const text = e.clipboardData.getData('text/plain');
      if (!text.includes('\x1b')) return;
      e.preventDefault();
      document.execCommand('insertText', false, stripAnsi(text));
    });
    el.editor.addEventListener('scroll', () => scheduleSync('editor'), { passive: true });
    el.previewPane.addEventListener('scroll', () => scheduleSync('preview'), { passive: true });
    el.preview.addEventListener('load', invalidateAnchors, true); // images changing height
    window.addEventListener('resize', invalidateAnchors);

    // Paste outside the editor: fill an empty tab, otherwise open a new one.
    document.addEventListener('paste', (e) => {
      if (e.target === el.editor || e.target.isContentEditable || e.target.closest?.('input, textarea, dialog')) return;
      const text = e.clipboardData.getData('text/plain');
      if (!text) return;
      e.preventDefault();
      receiveText(text);
    });
    // Text copied out of rtler itself shouldn't come back in through auto-capture.
    const noteCopy = () => {
      const ta = el.editor;
      const text = document.activeElement === ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : String(document.getSelection());
      if (text) rememberClip(text);
    };
    document.addEventListener('copy', noteCopy);
    document.addEventListener('cut', noteCopy);
    window.addEventListener('focus', captureClipboard);

    window.addEventListener('beforeprint', () => { $('#hljs-dark').disabled = true; $('#hljs-light').disabled = false; });
    window.addEventListener('afterprint', renderToolbar);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMenu();
        if (document.body.classList.contains('zen') && !document.querySelector('dialog[open]')) toggleZen(false);
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyK') {
        e.preventDefault();
        if (el.palette.open) el.palette.close(); else openPalette();
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const t = active();
      const idx = state.tabs.indexOf(t);
      const actions = {
        KeyT: () => { newTab(); el.editor.focus(); },
        KeyW: () => closeTab(t.id),
        KeyP: () => togglePin(t.id),
        BracketLeft: () => activate(state.tabs[(idx - 1 + state.tabs.length) % state.tabs.length].id),
        BracketRight: () => activate(state.tabs[(idx + 1) % state.tabs.length].id),
        KeyM: () => setOption('format', t.format === 'md' ? 'text' : 'md'),
        KeyR: () => setOption('dir', cycle(DIRS, t.dir)),
        KeyV: () => setOption('view', cycle(VIEWS, t.view)),
        KeyH: openHistory,
        KeyZ: () => toggleZen(),
        KeyL: toggleTheme,
        Slash: () => el.help.showModal(),
      };
      let fn = actions[e.code];
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (digit) fn = () => { const target = state.tabs[+digit[1] - 1]; if (target) activate(target.id); };
      if (fn) { e.preventDefault(); fn(); }
    });

    document.addEventListener('click', (e) => { if (!el.menu.contains(e.target)) closeMenu(); });
    window.addEventListener('blur', closeMenu);

    // Resizable split
    el.divider.addEventListener('pointerdown', (e) => {
      el.divider.setPointerCapture(e.pointerId);
      const rect = el.workspace.getBoundingClientRect();
      const move = (ev) => {
        state.split = Math.min(85, Math.max(15, ((ev.clientX - rect.left) / rect.width) * 100));
        renderToolbar();
      };
      const up = () => {
        el.divider.removeEventListener('pointermove', move);
        el.divider.removeEventListener('pointerup', up);
        save();
      };
      el.divider.addEventListener('pointermove', move);
      el.divider.addEventListener('pointerup', up);
    });
    el.divider.ondblclick = () => { state.split = 50; renderToolbar(); save(); };

    // Drop files to open them as tabs
    let dragDepth = 0;
    const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; document.body.classList.add('dragging'); } });
    window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      document.body.classList.remove('dragging');
      for (const f of e.dataTransfer.files) {
        if (f.size > 20 * 1024 * 1024) { toast(`«${f.name}» خیلی بزرگه`); continue; }
        const text = await f.text();
        receiveText(text, { title: f.name, format: /\.(md|markdown|mdx)$/i.test(f.name) ? 'md' : 'text' });
      }
    });
  }

  // Text sent from the terminal (`rtler.py push`) or from the Claude Code hook
  async function pollInbox() {
    try {
      const r = await fetch('api/inbox', { cache: 'no-store' });
      if (r.ok) {
        for (const item of await r.json()) {
          const tab = receiveText(item.content, item);
          toast(item.key?.startsWith('claude:') ? `پاسخ جدید Claude در «${tabTitle(tab)}»` : 'متن جدید از ترمینال رسید');
        }
      }
    } catch { /* server down; keep trying */ }
    setTimeout(pollInbox, 1500);
  }

  // ---------------------------------------------------------------- boot
  load().then(() => {
    bindEvents();
    renderAll();
    persistLocal();
    if (active().view !== 'preview') el.editor.focus();
    if (document.hasFocus()) captureClipboard();
    if (HAS_SERVER) pollInbox();
  });
})();
