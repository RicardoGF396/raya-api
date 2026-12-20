import { Router } from 'express';

/**
 * Swagger UI served from a pinned CDN build instead of swagger-ui-express.
 *
 * Vercel traces the imports of the entrypoint to decide what goes in the function bundle, and it
 * leaves the static files of swagger-ui-dist out — express.static then finds nothing and answers
 * HTML where the browser expects CSS and JavaScript. `functions.includeFiles` does not reach the
 * function the Express preset builds, so nothing on disk is dependable here.
 *
 * The version is pinned and both files carry a subresource integrity hash: the browser refuses
 * them if the CDN ever returns something else. The initializer is served from this origin, so the
 * page needs no inline script.
 */
const SWAGGER_VERSION = '5.36.0';
const CDN = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_VERSION}`;
const CSS_INTEGRITY = 'sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc';
const BUNDLE_INTEGRITY = 'sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+';

const OPENAPI_PATH = '/api/openapi.json';

const page = `<!doctype html>
<html lang="es-MX">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>Raya API</title>
    <link
      rel="stylesheet"
      href="${CDN}/swagger-ui.css"
      integrity="${CSS_INTEGRITY}"
      crossorigin="anonymous"
    />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script
      src="${CDN}/swagger-ui-bundle.js"
      integrity="${BUNDLE_INTEGRITY}"
      crossorigin="anonymous"
    ></script>
    <script src="/api/docs/initializer.js"></script>
  </body>
</html>
`;

const initializer = `window.ui = SwaggerUIBundle({
  url: '${OPENAPI_PATH}',
  dom_id: '#swagger-ui',
  deepLinking: true,
  persistAuthorization: true,
  tryItOutEnabled: true,
});
`;

/** Loosens the global policy only for this page, and only for the pinned CDN. */
const docsContentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' https://cdn.jsdelivr.net`,
  `style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'`,
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

export const docsRouter = Router();

docsRouter.get('/api/docs/initializer.js', (_req, res) => {
  res.type('application/javascript').send(initializer);
});

docsRouter.get('/api/docs', (_req, res) => {
  res.setHeader('Content-Security-Policy', docsContentSecurityPolicy);
  res.type('html').send(page);
});
