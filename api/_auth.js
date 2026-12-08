// Protección opcional: si defines APP_PASSWORD en Vercel, la web pedirá esa clave.
export function checkAuth(req, res) {
  const pw = process.env.APP_PASSWORD;
  if (pw && req.headers['x-app-key'] !== pw) {
    res.status(401).json({ error: 'auth' });
    return false;
  }
  return true;
}
