// Express app: JSON API + static frontend. Exported as a factory so tests
// can supply a stub resolver and a temp catalog.

import express from 'express';
import { isValidSource } from './youtube.js';
import { HttpError } from './errors.js';

export function createApp({ resolver, catalog, publicDir }) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/catalog', async (req, res) => {
    res.json({
      sections: await catalog.getSections(),
      custom: await catalog.listCustom(),
    });
  });

  app.post('/api/live', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!isValidSource(body.source)) {
      res.status(400).json({ error: 'Invalid source' });
      return;
    }
    const result = await resolver.resolve(body.source, { force: body.force === true });
    res.json(result);
  });

  app.post('/api/custom', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const record = await catalog.addCustom({ name: body.name, url: body.url });
    res.status(201).json(record);
  });

  app.delete('/api/custom/:id', async (req, res) => {
    await catalog.removeCustom(req.params.id);
    res.status(204).end();
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not Found' });
  });

  app.use(express.static(publicDir));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err && err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
    if (err && err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request body too large' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}
