// Entry point: wires the real resolver, catalog and app and listens on the LAN.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { createResolver } from './src/resolver.js';
import { createCatalog } from './src/catalog.js';

const root = path.dirname(fileURLToPath(import.meta.url));

const app = createApp({
  resolver: createResolver(),
  catalog: createCatalog({
    channelsFile: path.join(root, 'data', 'channels.json'),
    customFile: path.join(root, 'data', 'custom-channels.json'),
  }),
  publicDir: path.join(root, 'public'),
});

const port = Number(process.env.PORT) || 3000;

app.listen(port, '0.0.0.0', () => {
  console.log(`Newsroom Multiviewer running at http://localhost:${port}`);
});
