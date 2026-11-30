import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Controller, Get, Header, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Errors } from '../common/errors';

/** The generated spec lives at apps/api/openapi.json (run from apps/api, the repo root, or the container image). */
const CANDIDATES = [
  resolve(process.cwd(), 'openapi.json'),
  resolve(process.cwd(), 'apps/api/openapi.json'),
  resolve(__dirname, '../../openapi.json'),
];

let cached: string | null = null;
function spec(): string {
  if (cached) return cached;
  const file = CANDIDATES.find((p) => existsSync(p));
  if (!file) throw Errors.notFound('API specification');
  cached = readFileSync(file, 'utf8');
  return cached;
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Tanco Reserve API reference</title>
</head>
<body>
  <script id="api-reference" data-url="/openapi.json"></script>
  <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1"></script>
</body>
</html>`;

/** Generated OpenAPI 3.1 spec (docs-gen) and an interactive reference page. */
@Controller()
@SkipThrottle()
export class DocsController {
  @Get('openapi.json')
  @Header('Cache-Control', 'public, max-age=300')
  openapi(@Res() res: Response) {
    res.type('application/json').send(spec());
  }

  @Get('docs')
  page(@Res() res: Response) {
    res
      .setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; style-src 'self' https://cdn.jsdelivr.net https://fonts.googleapis.com 'unsafe-inline'; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net data:; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'",
      )
      .type('text/html')
      .send(PAGE);
  }
}
