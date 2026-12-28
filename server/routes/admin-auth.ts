import { Hono, type Context } from 'hono';
import { setCookie } from 'hono/cookie';
import type { SettingsRepo } from '../db/settings-repo.js';
import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  getAdminCookieToken,
  verifyAdminSessionToken,
} from '../middleware/auth.js';

const SESSION_MAX_AGE_SEC = 604800;

async function readJsonObject(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await c.req.json();
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed/empty JSON bodies
  }
  return null;
}

function setSessionCookie(c: Context, token: string): void {
  setCookie(c, ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function createAdminAuthRoutes(settingsRepo: SettingsRepo): Hono {
  const app = new Hono();

  app.get('/session', (c) => {
    const authEnabled = settingsRepo.isAdminAuthEnabled();
    let authenticated = true;

    if (authEnabled) {
      const token = getAdminCookieToken(c);
      const secret = settingsRepo.getSessionSecret();
      authenticated = verifyAdminSessionToken(token, secret);
    }

    return c.json({ authenticated, authEnabled });
  });

  app.post('/login', async (c) => {
    const authEnabled = settingsRepo.isAdminAuthEnabled();
    const body = await readJsonObject(c);
    const password = typeof body?.password === 'string' ? body.password : '';

    if (authEnabled && !settingsRepo.verifyAdminPassword(password)) {
      return c.json(
        {
          error: {
            message: 'Invalid admin password',
            type: 'authentication_error',
            code: 'invalid_password',
          },
        },
        401
      );
    }

    const token = createAdminSessionToken(settingsRepo.getSessionSecret());
    setSessionCookie(c, token);
    return c.json({ ok: true });
  });

  app.post('/logout', (c) => {
    setCookie(c, ADMIN_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 0,
    });
    return c.json({ ok: true });
  });

  app.put('/password', async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return c.json(
        {
          error: {
            message: 'Invalid JSON body',
            type: 'invalid_request_error',
            code: 'invalid_body',
          },
        },
        400
      );
    }

    const authEnabled = settingsRepo.isAdminAuthEnabled();
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (authEnabled) {
      const token = getAdminCookieToken(c);
      const secret = settingsRepo.getSessionSecret();
      if (!verifyAdminSessionToken(token, secret)) {
        return c.json(
          {
            error: {
              message: 'Unauthorized',
              type: 'authentication_error',
              code: 'unauthorized',
            },
          },
          401
        );
      }
      if (!settingsRepo.verifyAdminPassword(currentPassword)) {
        return c.json(
          {
            error: {
              message: 'Current password is incorrect',
              type: 'authentication_error',
              code: 'invalid_password',
            },
          },
          401
        );
      }
    }

    settingsRepo.setAdminPassword(newPassword);

    if (newPassword.length > 0) {
      const token = createAdminSessionToken(settingsRepo.getSessionSecret());
      setSessionCookie(c, token);
    }

    return c.json({ ok: true });
  });

  return app;
}
