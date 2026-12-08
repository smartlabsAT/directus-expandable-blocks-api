import type { NextFunction } from 'express';
import type { DirectusRequest, DirectusResponse } from '../types/directus-api';
import { FORBIDDEN_MESSAGE, FORBIDDEN_STATUS } from '../utils/errors';

/**
 * Lets only requests of a signed-in user through. Directus' authenticate middleware gives every request an
 * accountability - a request without token gets the public role with `user: null` - so the user is checked,
 * not the accountability.
 */
export function requireUser(req: DirectusRequest, res: DirectusResponse, next: NextFunction): void {
    if (req.accountability?.user) {
        next();
        return;
    }
    res.status(FORBIDDEN_STATUS).json({ error: 'Forbidden', details: FORBIDDEN_MESSAGE });
}
