// Мини-сервер тестовых DICOM для автотестов (порт 5180, CORS)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
const root = normalize(join(process.cwd(), 'testdata'));
createServer(async (req, res) => {
  const p = normalize(join(root, decodeURIComponent(req.url.split('?')[0])));
  if (!p.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const b = await readFile(p);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' }).end(b);
  } catch { res.writeHead(404, { 'access-control-allow-origin': '*' }).end(); }
}).listen(5180, () => console.log('testdata on :5180'));
