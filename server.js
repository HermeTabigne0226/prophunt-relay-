const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 4;
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// rooms: code -> { hostId: 1, nextId: 2, peers: Map<peerId, ws> }
const rooms = new Map();

function makeCode() {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = "";
    for (let i = 0; i < 4; i++) {
      code += CHARS[Math.floor(Math.random() * CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(msg));
  }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`Prop Hunt 3D Signaling Server OK (Active rooms: ${rooms.size})\n`);
});

const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  let myRoom = null;
  let myId = 0;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === "create") {
      if (myRoom) return;
      const code = makeCode();
      const peers = new Map();
      peers.set(1, ws);
      rooms.set(code, { hostId: 1, nextId: 2, peers });
      myRoom = code;
      myId = 1;
      send(ws, { type: "created", code, id: 1 });
      console.log(`[ROOM ${code}] Created`);
      return;
    }

    if (msg.type === "join") {
      if (myRoom) return;
      const code = String(msg.code || "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: "error", message: `Room "${code}" not found.` });
        return;
      }
      if (room.peers.size >= MAX_PLAYERS) {
        send(ws, { type: "error", message: `Room "${code}" is full (4/4).` });
        return;
      }
      const id = room.nextId++;
      const existingIds = Array.from(room.peers.keys());
      room.peers.set(id, ws);
      myRoom = code;
      myId = id;
      send(ws, { type: "joined", code, id, peers: existingIds });
      for (const [pid, pws] of room.peers.entries()) {
        if (pid !== id) {
          send(pws, { type: "peer_joined", id });
        }
      }
      console.log(`[ROOM ${code}] Peer ${id} joined (${room.peers.size}/4)`);
      return;
    }

    // Relay WebRTC SDP offers, answers, and ICE candidates between peers in the same room
    if (myRoom && (msg.type === "offer" || msg.type === "answer" || msg.type === "ice")) {
      const room = rooms.get(myRoom);
      if (!room) return;
      const targetWs = room.peers.get(Number(msg.to));
      if (targetWs) {
        send(targetWs, { ...msg, from: myId });
      }
    }
  });

  ws.on("close", () => {
    if (!myRoom) return;
    const room = rooms.get(myRoom);
    if (!room) return;
    room.peers.delete(myId);
    console.log(`[ROOM ${myRoom}] Peer ${myId} left (${room.peers.size} remaining)`);
    if (myId === room.hostId || room.peers.size === 0) {
      for (const [, pws] of room.peers.entries()) {
        send(pws, { type: "error", message: "Host closed the room." });
        pws.close();
      }
      rooms.delete(myRoom);
    } else {
      for (const [, pws] of room.peers.entries()) {
        send(pws, { type: "peer_left", id: myId });
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Prop Hunt 3D WebRTC Signaling Server running on port ${PORT}`);
});
