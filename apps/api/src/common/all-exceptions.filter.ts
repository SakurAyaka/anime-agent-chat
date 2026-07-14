import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload =
      exception instanceof HttpException ? exception.getResponse() : undefined;
    const body =
      payload && typeof payload === 'object'
        ? (payload as { code?: string; message?: string | string[] })
        : undefined;
    const rawMessage =
      body?.message ?? (typeof payload === 'string' ? payload : undefined);
    const message = Array.isArray(rawMessage)
      ? rawMessage.join('；')
      : rawMessage;

    if (status >= 500) {
      console.error(
        'request failed',
        exception instanceof Error ? exception.message : exception,
      );
    }
    response.status(status).json({
      code:
        body?.code ??
        (status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_FAILED'),
      message:
        message ??
        (status >= 500
          ? '服务器处理请求失败，请稍后重试或查看 API 日志。'
          : '请求未能完成。'),
      statusCode: status,
    });
  }
}
