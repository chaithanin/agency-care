import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { respondIoHidden } from './feature-flags';

/**
 * Refuses every route on a controller while respond.io is hidden (owner, 2026-10-26).
 *
 * Hiding the UI is not enough. The endpoints stay reachable to anything that has the URL — an open
 * tab from before the switch, a bookmark, a cached bundle — and each of them returns respond.io
 * data. The server has to refuse, or "hidden" means only "hidden from the menu".
 *
 * **404, not 403.** A 403 says "this exists and you may not see it", which invites somebody to ask
 * who can; while the feature is switched off the honest answer is that there is nothing here. It
 * also means the web's own "not found" handling applies with no new error path to write.
 */
@Injectable()
export class RespondIoHiddenGuard implements CanActivate {
  canActivate(): boolean {
    if (respondIoHidden()) throw new NotFoundException('Not found');
    return true;
  }
}
