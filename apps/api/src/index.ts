import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';

type Env = { Bindings: { APP_ENV: string; ALLOWED_ORIGINS?: string; SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string } };
const app = new Hono<Env>();

app.use('*', secureHeaders());
app.use('/api/*', cors({ origin: (origin, c) => (c.env.ALLOWED_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean).includes(origin) ? origin : '', allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'], allowHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'], credentials: true, maxAge: 600 }));
app.get('/health', (c) => c.json({ status: 'ok', service: 'bce-lms-api', version: '0.1.0', environment: c.env.APP_ENV, databaseConfigured: Boolean(c.env.SUPABASE_URL && c.env.SUPABASE_SERVICE_ROLE_KEY) }));
app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((error, c) => { console.error('Unhandled API error', error); return c.json({ error: 'Internal server error' }, 500); });

export default app;
