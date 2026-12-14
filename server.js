// Zamlod server using Google Gemini. Run: GEMINI_API_KEY=... node server.js
const http = require("http"), fs = require("fs"), path = require("path");
const KEY = process.env.GEMINI_API_KEY, PORT = process.env.PORT || 3000;
const MODEL = process.env.ZAMLOD_MODEL || "gemini-3.8-flash";
const FALLBACK = process.env.ZAMLOD_FALLBACK_MODEL || "gemini-3.5-flash-lite";
if (!KEY) { console.error("Set GEMINI_API_KEY first."); process.exit(1); }
const send = (res, code, obj) => { res.writeHead(code, {"Content-Type": "application/json"}); res.end(JSON.stringify(obj)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Try the main model, retry busy errors, then fall back to a second model.
async function askGemini(contents) {
  let last = {status: 502, error: "API error"};
  for (const model of [MODEL, FALLBACK]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
        method: "POST",
        headers: {"content-type": "application/json", "x-goog-api-key": KEY},
        body: JSON.stringify({contents})
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
        const text = parts.map(p => p.text || "").join("");
        if (text) return {text};
        return {status: 502, error: "Gemini returned no text (it may have blocked the request)."};
      }
      last = {status: 502, error: (d.error && d.error.message) || "API error"};
      console.error(model, r.status, last.error);
      if (![429, 500, 503].includes(r.status)) {
        if (r.status === 404) break; // model name not found: try the fallback
        return last;
      }
      await sleep(1500 * (attempt + 1));
    }
  }
  return last;
}

http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    res.writeHead(200, {"Content-Type": "text/html; charset=utf-8"});
    return res.end(fs.readFileSync(path.join(__dirname, "index.html")));
  }
  if (req.method === "POST" && req.url === "/api/chat") {
    let body = ""; for await (const c of req) { body += c; if (body.length > 1e6) return send(res, 413, {error: "Too large"}); }
    try {
      const {messages} = JSON.parse(body);
      const contents = messages.map(m => ({role: m.role === "assistant" ? "model" : "user", parts: [{text: m.content}]}));
      const out = await askGemini(contents);
      if (out.text) return send(res, 200, {text: out.text});
      send(res, out.status, {error: out.error});
    } catch (e) { send(res, 500, {error: "Server error"}); }
    return;
  }
  send(res, 404, {error: "Not found"});
}).listen(PORT, () => console.log("Zamlod running at http://localhost:" + PORT));
