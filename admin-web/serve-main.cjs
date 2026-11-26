const http = require('node:http');
const path = require('node:path');
const express = require('../backend/node_modules/express');
const helmet = require('../backend/node_modules/helmet');

function createAdminHost({ port = 5173, backendPort = 3001, directory = path.join(__dirname, 'dist') } = {}) {
  const browserHost = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({
    strictTransportSecurity: false,
    contentSecurityPolicy: { directives: {
      imgSrc: ["'self'", 'blob:', 'https:'],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null,
    } },
  }));

  app.use((req, res, next) => {
    if (!browserHost.has(req.headers.host)) {
      res.sendStatus(421);
      return;
    }
    next();
  });

  app.use('/api', (req, res) => {
    const origin = req.headers.origin;
    if ((origin && origin !== 'http://' + req.headers.host) || req.headers['sec-fetch-site'] === 'cross-site') {
      res.sendStatus(403);
      return;
    }
    const headers = { ...req.headers, host: '127.0.0.1:' + backendPort };
    delete headers.origin;
    delete headers.connection;
    const upstream = http.request({
      hostname: '127.0.0.1', port: backendPort, path: req.originalUrl, method: req.method, headers, timeout: 20000,
    }, response => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => {
      if (!res.headersSent) res.status(502).json({ error: { message: 'Chưa kết nối được Backend.' } });
      else res.destroy();
    });
    res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
    req.pipe(upstream);
  });

  app.use(express.static(directory, {
    setHeaders(response, file) {
      if (path.extname(file) === '.html') response.setHeader('Cache-Control', 'no-cache');
    },
  }));
  return app;
}

if (require.main === module) {
  createAdminHost().listen(5173, '127.0.0.1', () => console.log('TroHome Admin Web: http://127.0.0.1:5173/'));
}
module.exports = { createAdminHost };
