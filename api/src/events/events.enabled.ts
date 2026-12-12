import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';

export const eventsEnabled = () => process.env.EVENTS_ENABLED === '1';

/** Feature flag: when EVENTS_ENABLED != 1 every Events route answers 404, exactly as if the module did not exist. */
@Injectable()
export class EventsEnabledGuard implements CanActivate {
  canActivate() { if (!eventsEnabled()) throw new NotFoundException(); return true; }
}
