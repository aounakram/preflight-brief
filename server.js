import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = 3008;

// Serve built React app
app.use(express.static(join(__dirname, 'dist')));

// Proxy endpoints for aviation APIs (avoids CORS)
app.get('/api/metar', async (req, res) => {
  try {
    const r = await fetch('https://aviationweather.gov/api/data/metar?ids=KMGJ&format=json');
    const data = await r.json();
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/taf', async (req, res) => {
  try {
    const r = await fetch('https://aviationweather.gov/api/data/taf?ids=KSWF&format=json');
    const data = await r.json();
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/winds', async (req, res) => {
  try {
    const r = await fetch('https://aviationweather.gov/api/data/windtemp?region=bos&level=low&fcst=06');
    const text = await r.text();
    res.type('text/plain').send(text);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/notams', async (req, res) => {
  try {
    const r = await fetch('https://external-api.faa.gov/notamapi/v1/notams?icaoLocation=KMGJ&notamType=N&pageSize=20', {
      headers: { 'Accept': 'application/json' }
    });
    if (r.ok) {
      const data = await r.json();
      res.json(data);
    } else {
      res.status(r.status).json({ error: `FAA API returned ${r.status}` });
    }
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// SPA fallback
app.use((req, res) => {
  res.sendFile(join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Pre-Flight Brief running on http://localhost:${PORT}`);
});
