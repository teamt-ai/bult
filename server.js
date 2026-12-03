const http = require('http');
const fs = require('fs');
const path = require('path');

// Simple .env parser
if (fs.existsSync(path.join(__dirname, '.env'))) {
  const envContent = fs.readFileSync(path.join(__dirname, '.env'), 'utf-8');
  envContent.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const idx = trimmed.indexOf('=');
      if (idx !== -1) {
        const key = trimmed.substring(0, idx).trim();
        const val = trimmed.substring(idx + 1).trim();
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  });
}

const chatHandler = require('./api/chat.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);
  const pathname = urlObj.pathname;

  if (pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    const key = process.env.GEMINI_API_KEY || '';
    res.end(JSON.stringify({
      status: 'online',
      gemini: {
        connected: Boolean(key),
        model: 'Gemini 3.5 Flash',
        tier: 'Free Tier Active',
        maskedKey: key ? (key.substring(0, 6) + '...' + key.slice(-4)) : null
      }
    }));
    return;
  }

  if (pathname === '/api/chat') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        req.body = body ? JSON.parse(body) : {};
      } catch (e) {
        req.body = {};
      }
      res.status = function(code) {
        this.statusCode = code;
        return this;
      };
      res.json = function(data) {
        this.setHeader('Content-Type', 'application/json');
        this.end(JSON.stringify(data));
      };
      chatHandler(req, res);
    });
    return;
  }

  // Route rewrites matching vercel.json
  let filePath = pathname === '/' ? '/index.html' : pathname;
  if (filePath === '/dashboard') filePath = '/dashboard.html';
  if (filePath === '/auth' || filePath === '/signin' || filePath === '/signup' || filePath === '/login') filePath = '/auth.html';
  if (filePath === '/build') filePath = '/build.html';
  if (filePath === '/customize') filePath = '/customize.html';
  if (filePath === '/demo' || filePath === '/sandbox') filePath = '/demo.html';
  if (filePath.startsWith('/chat/')) filePath = '/chat.html';

  let safePath = path.normalize(filePath).replace(/^(\.\.[\/\\])+/, '');
  let absolutePath = path.join(__dirname, safePath);

  fs.stat(absolutePath, (err, stats) => {
    if (err || !stats.isFile()) {
      const htmlPath = absolutePath + '.html';
      if (fs.existsSync(htmlPath)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(htmlPath).pipe(res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }

    const ext = path.extname(absolutePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(absolutePath).pipe(res);
  });
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Bult server running at http://localhost:${PORT}/`);
});
