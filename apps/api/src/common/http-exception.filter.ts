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
      return res.status(exception.status).json({
        error: { code: exception.code, message: exception.message, details: exception.details, request_id },
      });
    }
    if (exception instanceof ThrottlerException) {
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests', request_id } });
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
