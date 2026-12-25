const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 4;
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// rooms: code -> { code, name, password, map, inProgress, hostId: 1, nextId: 2, peers: Map<peerId, ws> }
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

function serializeRooms() {
  const list = [];
  for (const r of rooms.values()) {
    list.push({
      code: r.code,
      name: r.name,
      map: r.map,
      players: r.peers.size,
      maxPlayers: MAX_PLAYERS,
      hasPassword: Boolean(r.password),
      inProgress: Boolean(r.inProgress),
    });
  }
  return list;
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`Prop Hunt 3D Relay Server OK (Active rooms: ${rooms.size})\n`);
});

const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  let myRoom = null;
  let myId = 0;

  ws.on("message", (data, isBinary) => {
    // Binary packet relay (Godot MultiplayerAPI framed bytes)
    if (isBinary) {
      if (!myRoom || !data || data.length < 10) return;
      const room = rooms.get(myRoom);
      if (!room) return;
      const buf = Buffer.from(data);
      const targetId = buf.readInt32LE(0);
      // Authoritatively stamp sender peer ID
      buf.writeInt32LE(myId, 4);

      if (targetId === 0) {
        for (const [pid, pws] of room.peers.entries()) {
          if (pid !== myId && pws.readyState === 1) {
            pws.send(buf, { binary: true });
          }
        }
      } else if (targetId > 0) {
        const targetWs = room.peers.get(targetId);
        if (targetWs && targetWs.readyState === 1) {
          targetWs.send(buf, { binary: true });
        }
      } else {
        const excludeId = -targetId;
        for (const [pid, pws] of room.peers.entries()) {
          if (pid !== myId && pid !== excludeId && pws.readyState === 1) {
            pws.send(buf, { binary: true });
          }
        }
      }
      return;
    }

    // Text JSON control messages
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === "list_rooms") {
      send(ws, { type: "rooms", rooms: serializeRooms() });
      return;
    }

    if (msg.type === "create") {
      if (myRoom) return;
      const code = makeCode();
      const rawName = String(msg.name || "").trim().slice(0, 24);
      const roomName = rawName.length > 0 ? rawName : "Prop Hunt Room";
      const password = String(msg.password || "").trim().slice(0, 20);
      const mapId = String(msg.map || "sunny").trim() || "sunny";
      const peers = new Map();
      peers.set(1, ws);
      rooms.set(code, {
        code,
        name: roomName,
        password,
        map: mapId,
        inProgress: false,
        hostId: 1,
        nextId: 2,
        peers,
      });
      myRoom = code;
      myId = 1;
      send(ws, {
        type: "created",
        code,
        id: 1,
        name: roomName,
        hasPassword: Boolean(password),
      });
      console.log(`[ROOM ${code}] Created "${roomName}" (locked=${Boolean(password)}, map=${mapId})`);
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
      if (room.inProgress) {
        send(ws, { type: "error", message: `Room "${code}" is already in a match!` });
        return;
      }
      if (room.peers.size >= MAX_PLAYERS) {
        send(ws, { type: "error", message: `Room "${code}" is full (4/4).` });
        return;
      }
      if (room.password && String(msg.password || "") !== room.password) {
        send(ws, { type: "error", message: "Wrong password!" });
        return;
      }
      const id = room.nextId++;
      const existingIds = Array.from(room.peers.keys());
      room.peers.set(id, ws);
      myRoom = code;
      myId = id;
      send(ws, {
        type: "joined",
        code,
        id,
        name: room.name,
        hasPassword: Boolean(room.password),
        peers: existingIds,
      });
      for (const [pid, pws] of room.peers.entries()) {
        if (pid !== id) {
          send(pws, { type: "peer_joined", id });
        }
      }
      console.log(`[ROOM ${code}] Peer ${id} joined (${room.peers.size}/${MAX_PLAYERS})`);
      return;
    }

    if (msg.type === "update_room" && myRoom) {
      const room = rooms.get(myRoom);
      if (!room || myId !== room.hostId) return;
      if (typeof msg.map === "string" && msg.map.trim().length > 0) {
        room.map = msg.map.trim();
      }
      if (typeof msg.inProgress === "boolean") {
        room.inProgress = msg.inProgress;
      }
      return;
    }

    if (msg.type === "kick" && myRoom) {
      const room = rooms.get(myRoom);
      if (!room || myId !== room.hostId) return;
      const targetId = Number(msg.id);
      if (targetId && targetId !== room.hostId) {
        const targetWs = room.peers.get(targetId);
        if (targetWs) {
          send(targetWs, { type: "error", message: "Removed from room by host." });
          targetWs.close();
        }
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
  console.log(`Prop Hunt 3D Cross-Play WebSocket Relay Server running on port ${PORT}`);
});
