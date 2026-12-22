import { describe, expect, it } from 'vitest';

const ID = '00000000-0000-4000-8000-000000000001';

describe('the expense, concept and agreement endpoints (sprint 5)', () => {
  const endpoints: Array<['get' | 'post' | 'patch', string]> = [
    ['get', `/expenses?weekId=${ID}`],
    ['post', '/expenses'],
    ['patch', `/expenses/${ID}`],
    ['post', `/expenses/${ID}/review`],
    ['post', `/expenses/${ID}/cancel`],
    ['get', `/pay-items?weekId=${ID}`],
    ['post', '/pay-items'],
    ['post', `/pay-items/${ID}/cancel`],
    ['get', `/agreements?weekId=${ID}`],
    ['post', '/agreements'],
    ['post', `/agreements/${ID}/decide`],
    ['post', `/agreements/${ID}/cancel`],
  ];

  it('are closed without a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');
    for (const [method, path] of endpoints) {
      expect(
        (await request(app)[method](`/api/v1${path}`).send({})).status,
        `${method} ${path}`,
      ).toBe(401);
    }
  });

  it('are in the OpenAPI document', async () => {
    const { buildOpenApiDocument } = await import('../src/core/openapi.js');
    const paths = buildOpenApiDocument().paths ?? {};
    for (const [method, path] of endpoints) {
      const documented = path.split('?')[0]!.replace(ID, '{id}');
      expect(paths[`/api/v1${documented}`]?.[method], `${method} ${documented}`).toBeDefined();
    }
  });
});
