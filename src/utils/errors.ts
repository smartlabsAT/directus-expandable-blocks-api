/** HTTP status of a forbidden request */
export const FORBIDDEN_STATUS = 403;

/** Directus' own answer for a collection or item the user cannot access - it does not tell whether it exists */
export const FORBIDDEN_MESSAGE = "You don't have permission to access this.";

/** A request the user may not make, answered like Directus' ForbiddenError */
export class ForbiddenRequestError extends Error {
    readonly status = FORBIDDEN_STATUS;

    constructor() {
        super(FORBIDDEN_MESSAGE);
        this.name = 'ForbiddenRequestError';
    }
}

/** The HTTP status a Directus error carries (e.g. 403 of a ForbiddenError); undefined for other errors */
export function errorStatus(error: unknown): number | undefined {
    const status = (error as { status?: unknown } | null)?.status;
    return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}
