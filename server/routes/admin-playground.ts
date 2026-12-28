import { Hono, type Context } from 'hono';
import { forwardToMoss, type ProxyDeps } from './proxy.js';
import { getClientIp } from '../middleware/auth.js';

export function createAdminPlaygroundRoutes(proxyDeps: ProxyDeps): Hono {
  const app = new Hono();

  const forward = (c: Context, targetPath: string): Promise<Response> => {
    const queryString = new URL(c.req.url).search.slice(1);
    return forwardToMoss(c, proxyDeps, {
      source: 'playground',
      targetPath,
      queryString,
      clientKey: null,
      clientIp: getClientIp(c),
    });
  };

  app.get('/models', (c) => forward(c, '/v1/models'));

  app.get('/voices/public', (c) => forward(c, '/v1/audio/voices/public'));

  app.get('/voices/private', (c) => forward(c, '/v1/audio/voices/private'));

  app.post('/voices', (c) => forward(c, '/v1/audio/voices'));

  app.post('/speech', (c) => forward(c, '/v1/audio/speech'));

  app.post('/speech/speakers', (c) => forward(c, '/v1/audio/speech/speakers'));

  app.post('/voice/generations', (c) => forward(c, '/v1/audio/voice/generations'));

  app.get('/tasks/:taskId', (c) => {
    const taskId = c.req.param('taskId');
    return forward(c, `/v1/audio/tasks/${encodeURIComponent(taskId)}`);
  });

  return app;
}
