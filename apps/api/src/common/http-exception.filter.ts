import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ThrottlerException } from '@nestjs/throttler';
import { AppError } from './errors';

/** One error envelope for every failure. Internal details never leak to clients. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const request_id = req.id;

    if (exception instanceof AppError) {
      const retry = exception.details?.retry_after_seconds;
      if (typeof retry === 'number' && retry > 0) res.setHeader('Retry-After', String(Math.ceil(retry)));
      return res.status(exception.status).json({
        error: { code: exception.code, message: exception.message, details: exception.details, request_id },
      });
    }
    if (exception instanceof ThrottlerException) {
      // The throttler has already set Retry-After (seconds); repeat it in the body as retry guidance.
      const retry = Number(res.getHeader('Retry-After'));
      const details = Number.isFinite(retry) && retry > 0 ? { retry_after_seconds: retry } : undefined;
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later', details, request_id } });
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR';
      return res.status(status).json({ error: { code, message: exception.message, request_id } });
    }
    this.log.error({ request_id, path: req.url, err: exception instanceof Error ? exception.stack : exception });
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', request_id } });
  }
}
