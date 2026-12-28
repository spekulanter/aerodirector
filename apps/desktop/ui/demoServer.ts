// `AERO_DEMO_DIR=<folder> pnpm dev` shows the interface with real footage from
// a developer's own folder, without the app. Nothing of it is ever built in.

import { createReadStream, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { Plugin } from 'vite';

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

export function demoServer(folder: string | undefined): Plugin {
  // Only files the demo project itself names are served.
  const files: string[] = [];
  const numbers = new Map<string, number>();
  const place = (path: string) => {
    let n = numbers.get(path);
    if (n === undefined) {
      n = files.push(path) - 1;
      numbers.set(path, n);
    }
    return `/demo/file/${n}/${encodeURIComponent(basename(path))}`;
  };
  return {
    name: 'aerodirector-demo',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/demo', (req, res) => {
        const url = req.url ?? '';
        if (!folder) {
          res.statusCode = 404;
          res.end();
          return;
        }
        if (url.startsWith('/screen.json')) {
          const text = readFileSync(join(folder, 'raw.json'), 'utf8');
          const screen = JSON.parse(text, (key: string, value: unknown) => {
            if (typeof value === 'string' && /^(original_path|proxy_path|path)$/.test(key)) return place(value);
            return key === 'pictures' && Array.isArray(value) ? value.map((p: string) => place(p)) : value;
          }) as unknown;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(screen));
          return;
        }
        const path = files[Number(url.split('/')[2])];
        if (!path) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const { size } = statSync(path);
        res.setHeader('Content-Type', TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream');
        res.setHeader('Accept-Ranges', 'bytes');
        const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
        if (range) {
          const from = Number(range[1] || 0);
          const to = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1);
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${from}-${to}/${size}`);
          res.setHeader('Content-Length', to - from + 1);
          createReadStream(path, { start: from, end: to }).pipe(res);
        } else {
          res.setHeader('Content-Length', size);
          createReadStream(path).pipe(res);
        }
      });
    },
  };
}
