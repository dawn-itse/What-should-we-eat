const TUNNEL_NAME = 'angiday-app';
const PROBE_PATH = '/api/v1/gateway/livez';

function mountNgrokProbe(app, inspectBase, fetchImpl = fetch) {
  app.get(PROBE_PATH, (_req, res) => res.set('Cache-Control', 'no-store').json({ success: true, service: 'angiday-api-gateway' }));

  async function inspectTunnel() {
    try {
      const response = await fetchImpl(`${inspectBase}/api/tunnels`, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const { tunnels } = await response.json();
      if (!Array.isArray(tunnels)) return null;
      for (const tunnel of tunnels) {
        if (tunnel?.name !== TUNNEL_NAME || typeof tunnel.public_url !== 'string' || !URL.canParse(tunnel.public_url)) continue;
        const url = new URL(tunnel.public_url);
        if (url.protocol === 'https:' && !url.username && !url.password) return url.origin;
      }
    } catch {
      return null;
    }
    return null;
  }

  app.get('/metrics/ngrok', async (req, res) => {
    if (req.get('X-Forwarded-For') || req.get('X-Forwarded-Host') || req.get('X-Forwarded-Proto')) {
      return res.status(404).type('text/plain').send('404 Not Found');
    }
    const origin = await inspectTunnel();
    let success = false;
    let statusCode = 0;
    let duration = 0;
    if (origin) {
      const started = process.hrtime.bigint();
      try {
        const response = await fetchImpl(origin + PROBE_PATH, {
          headers: { 'ngrok-skip-browser-warning': '1' }, signal: AbortSignal.timeout(4000), redirect: 'error'
        });
        statusCode = response.status;
        const body = await response.json();
        success = statusCode === 200 && body?.success === true && body.service === 'angiday-api-gateway';
      } catch {
        // Keep exporting the observed HTTP code and the separate tunnel state.
      } finally {
        duration = Number(process.hrtime.bigint() - started) / 1e9;
      }
    }
    const metrics = [
      ['tunnel_active', 'Whether the inspector lists the application HTTPS tunnel', Number(Boolean(origin))],
      ['public_probe_success', 'Whether public HTTPS reaches the application gateway', Number(success)],
      ['public_probe_status_code', 'HTTP status code from the public probe, or zero when unavailable', statusCode],
      ['public_probe_duration_seconds', 'Duration of the public HTTPS probe in seconds', duration.toFixed(4)]
    ];
    const body = metrics.map(([name, help, value]) => {
      const metric = `angiday_ngrok_${name}`;
      return `# HELP ${metric} ${help}\n# TYPE ${metric} gauge\n${metric}{tunnel="${TUNNEL_NAME}"} ${value}`;
    }).join('\n');
    return res.set('Cache-Control', 'no-store').set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8').send(`${body}\n`);
  });
}

module.exports = { mountNgrokProbe };
