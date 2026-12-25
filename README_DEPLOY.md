# Deploy the Free WebRTC Signaling Server (Online Browser Multiplayer!)

This tiny Node.js server lets **itch.io Browser** players host and join **4-player online rooms** using simple **4-letter room codes** (no port forwarding, no VPN, zero game data passes through the server!).

## Option A — Deploy Free on Render.com (2 Minutes)
1. Push the `relay_server/` folder (or your repo) to GitHub.
2. Go to **https://render.com** → **New → Web Service** → connect your repo.
   - **Root Directory**: `relay_server`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Plan**: **Free**
3. Click **Create Web Service**. Once live, copy your URL (e.g., `https://prophunt-relay.onrender.com`).
4. In `scripts/network_manager.gd`, paste it with **`wss://`**:
   ```gdscript
   const DEFAULT_SIGNALING_URL := "wss://prophunt-relay.onrender.com"
   ```
5. Re-export your **Web** build in Godot 4.8 and upload `exports/PropHunt3D_v1.0_Web.zip` to itch.io!

## Option B — Test Locally First
```powershell
cd relay_server
npm install
npm start
```
Then temporarily set:
```gdscript
const DEFAULT_SIGNALING_URL := "ws://127.0.0.1:8080"
```
Open two browser tabs and create/join a 4-letter room code!
