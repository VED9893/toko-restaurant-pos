# TOKO Restaurant POS — Online Web Hosting Guide

Aap TOKO Restaurant POS ko **Windows Desktop (.exe)** ke saath-saath **Online Web Hosting** par bhi chala sakte hain — jisse mobile, tablet, laptop, ya multiple billing counters se ek saath browser me POS use ho sake!

---

## Option 1: 1-Click Cloud Hosting (Render.com / Railway / Coolify) — Recommended

1. **Render.com** par login karein -> **New +** -> **Blueprint** (ya **Web Service**) select karein.
2. GitHub repo **`VED9893/toko-restaurant-pos`** connect karein.
3. Render automatically `render.yaml` aur `Dockerfile` detect kar lega (persistent `/data` disk ke saath taki database kabhi reset na ho).
4. **Apply / Deploy** par click karein -> 2-3 minute me aapka live URL ready ho jayega (e.g. `https://toko-restaurant-pos.onrender.com`).

*(Railway.app ya Coolify me bhi seedha GitHub repo connect karein — `Dockerfile` automatically deploy ho jayega! Persistent volume `/data` par mount karein aur `DATA_DIR=/data` set karein.)*

---

## Option 2: Docker (Any VPS — Hostinger, DigitalOcean, AWS, Contabo)

```bash
git clone https://github.com/VED9893/toko-restaurant-pos.git
cd toko-restaurant-pos
docker build -t toko-pos .
docker run -d --name toko-pos --restart unless-stopped -p 3000:3000 -v toko_data:/data toko-pos
```

Ab browser me kholein: `http://YOUR-SERVER-IP:3000`

---

## Option 3: Node.js Hosting (Ubuntu VPS / cPanel Node.js / Local LAN Server)

Requirements: **Node.js 20+**

```bash
git clone https://github.com/VED9893/toko-restaurant-pos.git
cd toko-restaurant-pos
npm install
npm run build:web
PORT=3000 DATA_DIR=./data npm run start:web
```

- Production me 24x7 chalane ke liye PM2 use karein:
  ```bash
  npm i -g pm2
  pm2 start out/server/index.cjs --name toko-pos
  pm2 save
  ```

---

## Environment Variables
- `PORT`: Server port (default: `3000`)
- `HOST`: Bind address (default: `0.0.0.0`)
- `DATA_DIR`: SQLite database & automatic backup folder (default: `./data`)

## Health Check
- `GET /api/health` returns `{"ok":true,"app":"TOKO Restaurant POS","mode":"web"}`
