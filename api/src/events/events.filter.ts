import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { EvtError } from './events.util';

/** Maps the module's typed errors to the same {error,message} JSON shape the CEMS API/web client already uses. */
@Catch(EvtError)
export class EvtErrorFilter implements ExceptionFilter {
  catch(e: EvtError, host: ArgumentsHost) {
    host.switchToHttp().getResponse().status(e.status).json({ error: e.code, message: e.message, ...(e.extra ? { details: e.extra } : {}) });
  }
}
