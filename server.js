const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

/* ------------------------------------------------------------------ */
/* HTTP endpoint: download a received file                            */
/* ------------------------------------------------------------------ */
app.get('/download/:fileId', (req, res) => {
  try {
    const file = files.get(req.params.fileId);
    if (!file) {
      console.log(`[EZShare] download 404: ${req.params.fileId} (${files.size} files in memory)`);
      res.status(404).type('text/plain').send('File not found or expired');
      return;
    }
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
    console.log(`[EZShare] download 200: ${file.fileName} (${data.length} B) for fileId ${req.params.fileId}`);
    res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(file.fileName)}"`);
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Length', String(data.length));
    res.send(data);
  } catch (err) {
    res.status(500).type('text/plain').send('Download error');
  }
});

// Remove received files older than 10 minutes so memory doesn't grow unbounded
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, file] of files.entries()) {
    if (file.createdAt < cutoff) files.delete(id);
  }
}, 60 * 1000);

/* ------------------------------------------------------------------ */
/* WebSocket signalling + file relay                                  */
/* ------------------------------------------------------------------ */

// Icon for each detectable device type
const DEVICE_ICONS = {
  Android: '🤖',
  iOS: '📱',
  Windows: '🪟',
  Mac: '🍎',
  Linux: '🐧',
  Unknown: '💻',
};

function normalizeIp(ip) {
  return String(ip).replace(/^::ffff:/, '');
}

// Active WebSocket clients (kept in one list; effectively grouped by IP
// when the device list is broadcast - every entry carries its ip).
const clients = []; // { ws, ip, id, name, type }

// Received files held in memory until the server restarts
const files = new Map(); // fileId -> file record

function removeClient(client) {
  const idx = clients.indexOf(client);
  if (idx !== -1) clients.splice(idx, 1);
}

/* Send every client the list of other online devices (excluding itself).
   Called whenever someone joins or leaves. */
function broadcastDeviceList() {
  const all = clients.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    ip: c.ip,
  }));

  for (const client of clients) {
    const others = all.filter((d) => d.id !== client.id);
    const payload = JSON.stringify({
      type: 'devices',
      devices: others,
      self: { id: client.id, ip: client.ip },
    });
    if (client.ws.readyState === client.ws.OPEN) {
      client.ws.send(payload);
    }
  }
}

wss.on('connection', (ws, req) => {
  const ip = normalizeIp(req.socket.remoteAddress);
  let registered = false;
  let client = null; // { ws, ip, id, name, type }

  ws.on('message', (data, isBinary) => {
    /* --------------------------------------------------------------
       Binary frame: file transfer
       Layout: [UInt32BE headerLength][JSON header][raw file bytes]
       -------------------------------------------------------------- */
    if (isBinary) {
      if (!registered || !client) return;

      const headerLen = data.readUInt32BE(0);
      const meta = JSON.parse(data.subarray(4, 4 + headerLen).toString('utf8'));
      const fileData = Buffer.from(data.subarray(4 + headerLen));

      const fileId = 'f_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
      const file = {
        id: fileId,
        fileName: meta.fileName,
        fileSize: meta.fileSize,
        senderId: meta.senderId,
        senderName: meta.senderName,
        senderType: meta.senderType,
        senderIp: meta.senderIp,
        targetId: meta.targetId,
        data: fileData,
        createdAt: Date.now(),
      };
      files.set(fileId, file);
      console.log(`[EZShare] file ${meta.fileName} (${meta.fileSize} B) from ${meta.senderId} -> ${meta.targetId}`);

      // Acknowledge the sender
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({
          type: 'file-sent',
          transferId: meta.transferId,
          targetId: meta.targetId,
          fileId,
        }));
      }

      // Notify the target device if it is online
      const target = clients.find((c) => c.id === meta.targetId && c !== client);
      if (target && target.ws.readyState === target.ws.OPEN) {
        target.ws.send(JSON.stringify({
          type: 'incoming-file',
          id: fileId,
          fileName: meta.fileName,
          fileSize: meta.fileSize,
          senderId: meta.senderId,
          senderName: meta.senderName,
          senderType: meta.senderType,
          senderIp: meta.senderIp,
        }));
      }
      return;
    }

    /* --------------------------------------------------------------
       Text frame: signalling (registration)
       -------------------------------------------------------------- */
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch (err) {
      return;
    }

    if (msg.action === 'register') {
      client = {
        ws,
        ip,
        id: msg.id,
        name: msg.name || `Device ${msg.id}`,
        type: msg.type || 'Unknown',
      };

      // Re-registering the same id replaces the old connection
      const existing = clients.findIndex((c) => c.id === client.id);
      if (existing !== -1) clients.splice(existing, 1);
      clients.push(client);
      registered = true;

      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({
          type: 'welcome',
          id: client.id,
          ip: client.ip,
          name: client.name,
        }));

        // Send any files that arrived while this device was offline
        const pending = Array.from(files.values()).filter((f) => f.targetId === client.id);
        if (pending.length) {
          ws.send(JSON.stringify({
            type: 'pending-files',
            files: pending.map((f) => ({
              id: f.id,
              fileName: f.fileName,
              fileSize: f.fileSize,
              senderId: f.senderId,
              senderName: f.senderName,
              senderType: f.senderType,
              senderIp: f.senderIp,
              createdAt: f.createdAt,
            })),
          }));
        }
      }

      broadcastDeviceList();
      console.log(`[EZShare] registered ${client.name} (${client.type}) @ ${ip}`);
    }
  });

  ws.on('close', () => {
    if (client) removeClient(client);
    broadcastDeviceList();
    console.log(`[EZShare] client @ ${ip} disconnected`);
  });

  ws.on('error', () => {
    ws.close();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`EZShare server running on http://0.0.0.0:${PORT}`);
});
