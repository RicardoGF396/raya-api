import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../src/db/prisma.js', () => ({ prisma: { $queryRaw: vi.fn(), $disconnect: vi.fn() } }));

const { app } = await import('../src/app.js');

describe('GET /api/docs', () => {
  it('serves the Swagger UI page as HTML', async () => {
    const response = await request(app).get('/api/docs');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('swagger-ui');
  });

  it('pins the CDN build and checks its integrity', async () => {
    const response = await request(app).get('/api/docs');

    // A floating version would silently change what the browser runs.
    expect(response.text).toMatch(/swagger-ui-dist@\d+\.\d+\.\d+\//);
    expect(response.text).not.toContain('swagger-ui-dist@latest');
    expect(response.text.match(/integrity="sha384-/g)).toHaveLength(2);
  });

  it('loads its initializer from this origin, so the page needs no inline script', async () => {
    const page = await request(app).get('/api/docs');
    expect(page.text).toContain('src="/api/docs/initializer.js"');
    expect(page.text).not.toMatch(/<script>[^<]/);

    const script = await request(app).get('/api/docs/initializer.js');
    expect(script.status).toBe(200);
    expect(script.headers['content-type']).toMatch(/javascript/);
    expect(script.text).toContain('/api/openapi.json');
  });

  it('allows the CDN only on this page', async () => {
    const docs = await request(app).get('/api/docs');
    expect(docs.headers['content-security-policy']).toContain('https://cdn.jsdelivr.net');

    const health = await request(app).get('/api/v1/health');
    expect(health.headers['content-security-policy'] ?? '').not.toContain('cdn.jsdelivr.net');
  });
});

describe('GET /api/openapi.json', () => {
  it('serves the document the page reads', async () => {
    const response = await request(app).get('/api/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.info.title).toBe('Raya API');
    expect(response.body.paths['/api/v1/health']).toBeDefined();
  });
});
