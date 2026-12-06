import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number(process.env.PORT || 3000);
const GITHUB_OWNER = process.env.GITHUB_OWNER || 'OmegaProjct';
const GITHUB_REPO = process.env.GITHUB_REPO || 'omega-id3-tag-editor';
const ACOUSTID_API_KEY = (process.env.ACOUSTID_API_KEY || '').trim();
const CACHE_TTL_MS = 5 * 60 * 1000;

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

let releaseCache = { fetchedAt: 0, data: null };
const rateBuckets = new Map();

function getClientIp(req) {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkRateLimit(ip, limitPerMin = 150) {
  const now = Date.now();
  const windowStart = now - 60_000;
  const arr = (rateBuckets.get(ip) || []).filter((ts) => ts > windowStart);
  if (arr.length >= limitPerMin) {
    rateBuckets.set(ip, arr);
    return false;
  }
  arr.push(now);
  rateBuckets.set(ip, arr);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.every((ts) => ts <= windowStart)) rateBuckets.delete(k);
    }
  }
  return true;
}

export function isAllowedGitHubDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function pickWindowsAsset(assets) {
  if (!Array.isArray(assets)) return null;
  const exe = assets.find(
    (a) =>
      typeof a?.name === 'string' &&
      a.name.toLowerCase().endsWith('.exe') &&
      isAllowedGitHubDownloadUrl(a.browser_download_url),
  );
  if (exe) return exe;
  return (
    assets.find(
      (a) =>
        typeof a?.name === 'string' &&
        a.name.toLowerCase().endsWith('.msi') &&
        isAllowedGitHubDownloadUrl(a.browser_download_url),
    ) || null
  );
}

async function fetchLatestReleaseInfo() {
  const now = Date.now();
  if (releaseCache.data && now - releaseCache.fetchedAt < CACHE_TTL_MS) {
    return releaseCache.data;
  }

  const repoUrl = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
  try {
    const apiUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
    const resp = await fetch(apiUrl, {
      headers: {
        'User-Agent': 'OmegaID3TagEditor-Landing/1.0',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) {
      return { available: false, githubUrl: repoUrl };
    }
    const json = await resp.json();
    const asset = pickWindowsAsset(json.assets);
    if (!asset) {
      return { available: false, version: json.tag_name || null, githubUrl: repoUrl };
    }

    const data = {
      available: true,
      version: String(json.tag_name || '').trim(),
      assetName: String(asset.name).replace(/[^a-zA-Z0-9._-]/g, '_'),
      assetSizeBytes: Number(asset.size || 0),
      downloadUrl: String(asset.browser_download_url),
      publishedAt: json.published_at || null,
      githubUrl: repoUrl,
    };
    releaseCache = { fetchedAt: now, data };
    return data;
  } catch {
    return { available: false, githubUrl: repoUrl };
  }
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(res, status, obj) {
  setSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleDownloadLatest(res) {
  const info = await fetchLatestReleaseInfo();
  if (!info.available || !isAllowedGitHubDownloadUrl(info.downloadUrl)) {
    sendJson(res, 503, { error: 'Kein aktueller Windows-Installer verfügbar' });
    return;
  }

  let currentUrl = info.downloadUrl;
  let upstream = null;

  try {
    for (let hop = 0; hop < 4; hop += 1) {
      if (!isAllowedGitHubDownloadUrl(currentUrl)) {
        sendJson(res, 502, { error: 'Ungültige Download-Quelle' });
        return;
      }
      const r = await fetch(currentUrl, {
        headers: { 'User-Agent': 'OmegaID3TagEditor-Landing/1.0' },
        redirect: 'manual',
        signal: AbortSignal.timeout(25000),
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get('location');
        if (!loc) break;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      upstream = r;
      break;
    }

    if (!upstream || !upstream.ok || !upstream.body) {
      sendJson(res, 502, { error: 'Installer konnte nicht geladen werden' });
      return;
    }

    setSecurityHeaders(res);
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${info.assetName}"`,
      'Cache-Control': 'no-store',
    };
    const len = upstream.headers.get('content-length');
    if (len) headers['Content-Length'] = len;
    res.writeHead(200, headers);

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch {
    if (!res.headersSent) {
      sendJson(res, 502, { error: 'Download fehlgeschlagen' });
    } else {
      res.end();
    }
  }
}

async function readBodyLimited(req, maxBytes = 32768) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handleFingerprintLookup(req, res) {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 150)) {
    sendJson(res, 429, { status: 'error', error: { message: 'Rate limit exceeded' } });
    return;
  }

  let body;
  try {
    const raw = await readBodyLimited(req, 32768);
    body = JSON.parse(raw);
  } catch (err) {
    const code = err?.message === 'BODY_TOO_LARGE' ? 413 : 400;
    sendJson(res, code, { status: 'error', error: { message: 'Invalid JSON request' } });
    return;
  }

  const duration = Number(body?.duration);
  const fingerprint = typeof body?.fingerprint === 'string' ? body.fingerprint.trim() : '';
  if (
    !Number.isInteger(duration) ||
    duration <= 0 ||
    duration > 86400 ||
    fingerprint.length < 10 ||
    fingerprint.length > 24000 ||
    !/^[A-Za-z0-9_-]+$/.test(fingerprint)
  ) {
    sendJson(res, 400, { status: 'error', error: { message: 'Invalid duration or fingerprint' } });
    return;
  }

  if (!ACOUSTID_API_KEY) {
    sendJson(res, 503, { status: 'error', error: { message: 'AcoustID key not configured on relay' } });
    return;
  }

  try {
    const form = new URLSearchParams({
      client: ACOUSTID_API_KEY,
      duration: String(duration),
      fingerprint,
      meta: 'recordings releasegroups releases compress',
    });
    const upstream = await fetch('https://api.acoustid.org/v2/lookup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'OmegaID3TagEditor-Relay/1.0',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const text = await upstream.text();
    setSecurityHeaders(res);
    res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(text);
  } catch {
    sendJson(res, 502, { status: 'error', error: { message: 'Upstream AcoustID lookup failed' } });
  }
}

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    setSecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

export function createAppServer() {
  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && reqUrl.pathname === '/api/latest-release') {
      void fetchLatestReleaseInfo().then((info) => {
        const { downloadUrl: _omit, ...publicInfo } = info;
        sendJson(res, 200, publicInfo);
      });
      return;
    }
    if (req.method === 'GET' && reqUrl.pathname === '/download/latest') {
      void handleDownloadLatest(res);
      return;
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/fingerprint/lookup') {
      void handleFingerprintLookup(req, res);
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(reqUrl.pathname, res);
      return;
    }
    res.writeHead(405);
    res.end('Method Not Allowed');
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createAppServer().listen(PORT, '0.0.0.0', () => {
    console.log(`Omega ID3 Tag Editor landing server listening on :${PORT}`);
  });
}
