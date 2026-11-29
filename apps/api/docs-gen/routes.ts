import type { INestApplication } from '@nestjs/common';

/** Every HTTP route the running Nest app registered, as "METHOD /openapi/{template}". */
export function registeredRoutes(app: INestApplication): string[] {
  const instance = app.getHttpAdapter().getInstance() as { router?: { stack: Layer[] }; _router?: { stack: Layer[] } };
  const stack = instance.router?.stack ?? instance._router?.stack ?? [];
  const out = new Set<string>();
  for (const layer of stack) {
    const route = layer.route;
    if (!route?.path) continue;
    for (const [method, on] of Object.entries(route.methods ?? {})) {
      if (!on || method === '_all') continue;
      out.add(`${method.toUpperCase()} ${toTemplate(String(route.path))}`);
    }
  }
  return [...out].sort();
}

export const toTemplate = (p: string) => p.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

interface Layer {
  route?: { path?: string; methods?: Record<string, boolean> };
}
