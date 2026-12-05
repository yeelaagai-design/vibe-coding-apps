// Peer-to-peer networking (PeerJS / WebRTC). The host's browser runs the game;
// guests send their position and actions, the host sends snapshots and events.
/* global Peer */
const PREFIX = 'matharim-mikdash-hanukkah-';

function peerOptions() {
  const p = new URLSearchParams(location.search);
  const opts = { debug: 0 };
  if (p.get('peerhost')) {
    opts.host = p.get('peerhost');
    opts.port = Number(p.get('peerport') || 9000);
    opts.path = p.get('peerpath') || '/';
    opts.secure = p.get('peersecure') === '1';
  }
  return opts;
}

export class Net {
  constructor() {
    this.peer = null;
    this.conns = new Map();
    this.hostConn = null;
    this.isHost = false;
    this.onMessage = null; // (fromId, msg)
    this.onJoin = null;
    this.onLeave = null;
    this.code = null;
  }

  static available() { return typeof Peer !== 'undefined'; }

  host(onReady, onError, tries = 0) {
    this.isHost = true;
    this.code = String(Math.floor(1000 + Math.random() * 9000));
    const peer = new Peer(PREFIX + this.code, peerOptions());
    this.peer = peer;
    peer.on('open', () => onReady(this.code));
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && tries < 5) {
        peer.destroy();
        this.host(onReady, onError, tries + 1);
      } else if (!this.conns.size) onError(err);
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* ignore */ } });
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        if (this.conns.size >= 3) { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
        this.conns.set(conn.peer, conn);
        if (this.onJoin) this.onJoin(conn.peer);
      });
      conn.on('data', (d) => { if (this.onMessage) this.onMessage(conn.peer, d); });
      conn.on('close', () => {
        if (this.conns.delete(conn.peer) && this.onLeave) this.onLeave(conn.peer);
      });
      conn.on('error', () => {});
    });
  }

  join(code, onOpen, onError) {
    this.isHost = false;
    this.code = code;
    const peer = new Peer(undefined, peerOptions());
    this.peer = peer;
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; onError({ type: 'timeout' }); } }, 15000);
    peer.on('open', (id) => {
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        if (done) return;
        done = true; clearTimeout(timer);
        this.hostConn = conn;
        onOpen(id);
      });
      conn.on('data', (d) => { if (this.onMessage) this.onMessage('host', d); });
      conn.on('close', () => { if (this.onLeave) this.onLeave('host'); });
      conn.on('error', () => {});
    });
    peer.on('error', (err) => {
      if (!done) { done = true; clearTimeout(timer); onError(err); }
    });
  }

  get myId() { return this.isHost ? 'host' : (this.peer && this.peer.id); }

  send(to, msg) {
    const c = this.conns.get(to);
    if (c && c.open) c.send(msg);
  }

  broadcast(msg, except) {
    for (const [id, c] of this.conns) if (id !== except && c.open) c.send(msg);
  }

  toHost(msg) { if (this.hostConn && this.hostConn.open) this.hostConn.send(msg); }

  close() {
    try { for (const c of this.conns.values()) c.close(); } catch (e) { /* ignore */ }
    try { if (this.hostConn) this.hostConn.close(); } catch (e) { /* ignore */ }
    try { if (this.peer) this.peer.destroy(); } catch (e) { /* ignore */ }
    this.conns.clear(); this.hostConn = null; this.peer = null;
  }
}
