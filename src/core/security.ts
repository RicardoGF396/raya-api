import type { RequestHandler } from 'express';
import type { HelmetOptions } from 'helmet';
import * as helmetModule from 'helmet';

type HelmetFactory = (options?: Readonly<HelmetOptions>) => RequestHandler;

/**
 * helmet declares `default` as a named export in its CommonJS types. A default import therefore
 * resolves to the module namespace — not the function — whenever the file is compiled as
 * CommonJS, which is what Vercel's builder does; locally, under NodeNext, it resolves fine.
 * Picking the callable out at runtime is correct under both module systems, and keeps the
 * workaround in one place instead of spreading through app.ts.
 */
const candidate = helmetModule as unknown as { default?: HelmetFactory };

export const helmet: HelmetFactory =
  typeof candidate.default === 'function'
    ? candidate.default
    : (helmetModule as unknown as HelmetFactory);
