import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { MetricsService } from './metrics.service.js';

const UNMATCHED_ROUTE = 'unmatched';

const matchedRouteSchema = z.object({ path: z.string() });

export function httpMetricsMiddleware(metrics: MetricsService) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const stopTimer = metrics.httpRequestDuration.startTimer();
    res.on('finish', () => {
      const route = matchedRouteSchema.safeParse(req.route);
      stopTimer({
        method: req.method,
        route: route.success
          ? `${req.baseUrl}${route.data.path}`
          : UNMATCHED_ROUTE,
        status: String(res.statusCode),
      });
    });
    next();
  };
}
