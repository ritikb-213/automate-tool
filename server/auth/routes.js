import { SESSION_DAYS } from './userLogin.js';

const readCookie = (req, name) => (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name)?.[1] || '';

/** Login routes plus the gate that closes every other API and file route to signed-out visitors. */
export function mountUserLogin(app, userLogin, { handle }) {
  // Cookies are shared between ports, so the port is part of the name.
  const names = (req) => {
    const port = req.socket.localPort;
    return { session: `tf_session_${port}`, state: `tf_state_${port}` };
  };
  const setCookie = (res, name, value, seconds) => res.append('Set-Cookie', `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${seconds}`);
  const remember = (req, res, token) => setCookie(res, names(req).session, token, SESSION_DAYS * 24 * 3600);
  const base = (req) => `http://127.0.0.1:${req.socket.localPort}`;

  app.get('/auth/google/start', (req, res) => {
    // Google sends people back to 127.0.0.1, so the whole sign-in has to happen on that address.
    if (!req.headers.host.startsWith('127.0.0.1')) return res.redirect(`${base(req)}/auth/google/start`);
    try {
      const { url, state } = userLogin.start(base(req));
      setCookie(res, names(req).state, state, 600);
      return res.redirect(url);
    } catch (err) {
      return res.redirect(`/#/login-error/${encodeURIComponent(err.message)}`);
    }
  });

  // Google's answer arrives at the root address with ?state=…&code=…
  app.get('/', async (req, res, next) => {
    if (!req.query.state || !(req.query.code || req.query.error)) return next();
    try {
      const token = await userLogin.finish(req.query, readCookie(req, names(req).state));
      remember(req, res, token);
      setCookie(res, names(req).state, '', 0);
      return res.redirect('/');
    } catch (err) {
      return res.redirect(`/#/login-error/${encodeURIComponent(err.message)}`);
    }
  });

  const current = (req) => userLogin.user(readCookie(req, names(req).session));
  app.get('/api/auth/status', handle((req) => {
    const user = current(req);
    return { ...userLogin.status(), user: user && { email: user.email, name: user.name } };
  }));
  app.post('/api/auth/setup', handle((req) => { userLogin.setup(req.body.clientId, req.body.clientSecret, !!current(req)); }));
  for (const [route, action] of [['signup', userLogin.createAccount], ['login', userLogin.signIn]]) {
    app.post(`/api/auth/${route}`, (req, res) => {
      try {
        remember(req, res, action(req.body.email, req.body.password));
        res.json({ ok: true });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    });
  }

  app.use(['/api', '/files'], (req, res, next) => {
    const token = readCookie(req, names(req).session);
    const user = userLogin.user(token);
    if (!user) return res.status(401).json({ error: 'Log in with Google first' });
    if (user.renewed) remember(req, res, token);
    return next();
  });

  app.post('/api/auth/logout', (req, res) => {
    userLogin.logout(readCookie(req, names(req).session));
    setCookie(res, names(req).session, '', 0);
    res.json({ ok: true });
  });
}
