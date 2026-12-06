# EZShare

EZShare is a tiny, single-file Node.js web app for sharing files between devices on the same network over WebSocket. It installs as a PWA on Android.

## Features

- Detects device type from `navigator.userAgent` (Android, iOS, Windows, Mac, Linux)
- Random 3-digit device ID
- WebSocket signalling + binary file relay
- Online device list broadcast (excluding yourself), grouped by IP
- Send tab: pick a device, tap to open the file picker, send the file
- Receive tab: incoming files with sender name/type and a Download button
- Basic `manifest.json` + service worker for PWA install on Android

## Project structure

```
server.js       # Single express + ws server
public/
  index.html    # SPA: tabs, device detection, WebSocket client, file transfer
  manifest.json # PWA manifest
  sw.js         # Service worker (cache-first app shell)
  icons/        # PWA icons (generated)
```

## Getting started

```bash
# Clone the repo
git clone https://github.com/RobloxGuest12/EZShare.git
cd EZShare

# Install dependencies
npm install

# Start the server
npm start
# or: node server.js

# Open http://<your-computer-ip>:3000 on your devices
```

## Requirements

- Node.js (v18+ recommended)
- `express` and `ws` (installed via `npm install`)

## How it works

1. Open the page on two devices connected to the same Wi-Fi.
2. Each device gets a random 3-digit ID and registers via WebSocket.
3. The server keeps a list of active clients grouped by IP and broadcasts the online device list (excluding the viewer) on join/leave.
4. In **Send**, tap a device on your network to open the file picker; the selected file is sent as a binary WebSocket frame to the target.
5. In **Receive**, incoming files appear with the sender's name/type and a Download button (served over HTTP from memory).
6. Files are held in memory only and expire after 10 minutes (or on server restart).

## License

MIT
