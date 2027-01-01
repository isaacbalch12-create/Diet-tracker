// Test stand-in for the Claude artifact runtime (window.claude): an in-memory
// document store persisted to localStorage, a fixed user id, scripted sampling.
(() => {
  const KEY = "fakeClaudeDb";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
  const store = load();
  const save = () => localStorage.setItem(KEY, JSON.stringify(store));
  const listeners = [];
  const snapDoc = (id, body) => ({ id, exists: !!body, data: () => (body ? JSON.parse(JSON.stringify(body)) : undefined), metadata: { fromCache: false, hasPendingWrites: false } });
  const inColl = (coll) => Object.keys(store).filter((p) => p.startsWith(coll + "/") && !p.slice(coll.length + 1).includes("/"));
  const notify = () => setTimeout(() => listeners.forEach((l) => l.fire()), 0);
  function query(coll, filters = [], order = null, lim = 1000) {
    const q = {
      where: (f, op, v) => query(coll, [...filters, [f, op, v]], order, lim),
      orderBy: (f, dir = "asc") => query(coll, filters, [f, dir], lim),
      limit: (n) => query(coll, filters, order, n),
      async get() {
        let ids = inColl(coll);
        let docs = ids.map((p) => ({ id: p.slice(coll.length + 1), body: store[p] }));
        for (const [f, op, v] of filters) docs = docs.filter((d) => (op === ">" ? d.body[f] > v : op === "==" ? d.body[f] === v : true));
        docs.sort((a, b) => (order ? (a.body[order[0]] < b.body[order[0]] ? -1 : 1) * (order[1] === "desc" ? -1 : 1) : a.id < b.id ? -1 : 1));
        docs = docs.slice(0, lim);
        const out = docs.map((d) => snapDoc(d.id, d.body));
        return { docs: out, size: out.length, empty: !out.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] };
      },
      onSnapshot(next) {
        const l = { fire: async () => next(await q.get()) };
        listeners.push(l);
        l.fire();
        return () => listeners.splice(listeners.indexOf(l), 1);
      },
      doc: (id) => doc(coll + "/" + id),
    };
    return q;
  }
  function doc(path) {
    return {
      id: path.split("/").pop(),
      path,
      async get() { return snapDoc(path.split("/").pop(), store[path]); },
      async set(body) { window.__dbWrites = (window.__dbWrites || 0) + 1; store[path] = JSON.parse(JSON.stringify(body)); save(); notify(); },
      async update(body) { store[path] = { ...store[path], ...body }; save(); notify(); },
      async delete() { delete store[path]; save(); notify(); },
      onSnapshot(next) { next(snapDoc(path.split("/").pop(), store[path])); return () => {}; },
      collection: (sub) => query(path + "/" + sub),
    };
  }
  const db = { collection: (p) => query(p), doc: (p) => doc(p) };
  const user = { id: async () => "u_test", me: async () => ({ id: "u_test" }), isOwner: async () => true, canEdit: async () => true, can: async () => true };
  const blobs = new Map();
  const assets = {
    async upload(blob) { const id = "a" + Math.random().toString(36).slice(2); const url = URL.createObjectURL(blob); blobs.set(id, url); return { id, url, sizeBytes: blob.size, contentType: blob.type }; },
    async list() { return { assets: [], usage: {} }; },
    async delete() {},
  };
  window.__downloads = [];
  const downloads = { async save(f) { window.__downloads.push({ filename: f.filename, size: f.data.size ?? f.data.length }); return { saved: true }; } };
  function sample(input, opts = {}) {
    const h = window.__fakeSample;
    if (!h) return Promise.reject({ code: "not_granted", message: "no fake" });
    return Promise.resolve(h(input, opts, false)).then((text) => { opts.onText?.({ text, delta: text }); return { text, truncated: false, sources: opts.webSearch ? window.__fakeSources || [] : undefined }; });
  }
  sample.json = (input, opts = {}) => {
    const h = window.__fakeSample;
    if (!h) return Promise.reject({ code: "not_granted", message: "no fake" });
    return Promise.resolve(h(input, opts, true)).then((t) => (typeof t === "string" ? JSON.parse(t) : t));
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: 4, maxInputBytes: 20e6, mediaTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"] }, tools: { maxCount: 20 }, webSearch: { maxSearches: 5 } });
  // Connectors: window.__fakeMcp(server, tool, input) answers calls; window.__fakeMcpSchemas["Server/tool"]
  // gives describeTool's schema; window.__fakeMcpFail = code makes every call fail with that code.
  window.__mcpCalls = [];
  const mcpCall = async (server, tool, input) => {
    window.__mcpCalls.push({ server, tool, input });
    if (window.__fakeMcpFail) throw { code: window.__fakeMcpFail, server, message: window.__fakeMcpFail };
    if (!window.__fakeMcp) throw { code: "server_not_connected", server, message: "not connected" };
    const payload = await window.__fakeMcp(server, tool, input);
    return { content: [{ type: "text", text: JSON.stringify(payload) }], payload };
  };
  const mcp = {
    callTool: mcpCall,
    watchTool(server, tool, input, handler) {
      let live = true;
      mcpCall(server, tool, input).then((result) => live && handler({ type: "data", result }), (error) => live && handler({ type: "error", error }));
      return () => { live = false; };
    },
    async describeTool(server, tool) {
      const schema = (window.__fakeMcpSchemas || {})[`${server}/${tool}`];
      if (!schema) throw { code: "not_granted", server, message: "not allowed yet" };
      return { server, name: tool, inputSchema: schema };
    },
  };
  const caps = { db, user, assets, downloads, sample, mcp };
  window.claude = { use: async (n) => caps[n] ?? null };
})();
