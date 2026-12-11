import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      if (req.headers.get("Upgrade") !== "websocket")
        return new Response("Expected websocket", { status: 426 });
      return env.LOBBY.get(env.LOBBY.idFromName("main")).fetch(req);
    }
    return new Response("Not found", { status: 404 });
  },
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiting = null;
    this.partner = new Map();
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.setup(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch {}
  }

  setup(ws) {
    let last = 0;
    ws.addEventListener("message", (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === "find") this.find(ws);
      else if (m.type === "leave") this.leave(ws);
      else if (m.type === "msg") {
        const now = Date.now();
        if (now - last < 300) return;
        last = now;
        const text = String(m.text || "").trim().slice(0, 1000);
        const p = this.partner.get(ws);
        if (p && text) this.send(p, { type: "msg", text });
      }
    });
    ws.addEventListener("close", () => this.leave(ws));
    ws.addEventListener("error", () => this.leave(ws));
  }

  leave(ws) {
    if (this.waiting === ws) this.waiting = null;
    const p = this.partner.get(ws);
    if (p) {
      this.partner.delete(ws);
      this.partner.delete(p);
      this.send(p, { type: "left" });
    }
  }

  find(ws) {
    this.leave(ws);
    if (this.waiting && this.waiting !== ws) {
      const other = this.waiting;
      this.waiting = null;
      this.partner.set(ws, other);
      this.partner.set(other, ws);
      this.send(ws, { type: "matched" });
      this.send(other, { type: "matched" });
    } else {
      this.waiting = ws;
      this.send(ws, { type: "waiting" });
    }
  }
}
