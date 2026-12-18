import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
// Importing the app registers every route's OpenAPI operation.
import '../src/app.js';
import { buildOpenApiDocument } from '../src/core/openapi.js';

const target = resolve(process.cwd(), 'openapi.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
 
console.warn(`OpenAPI written to ${target}`);
