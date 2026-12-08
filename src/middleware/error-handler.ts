import { errorStatus, GENERIC_ERROR_MESSAGE, INTERNAL_ERROR_STATUS } from '../utils/errors';

/**
 * Answers an error that reached the router. A client error keeps its message; a server error is answered with a
 * generic message and logged with its context (its message can carry SQL and bindings).
 */
export const errorHandler = (context: any) => {
    return (err: any, req: any, res: any, _next: any) => {
        const status = errorStatus(err) ?? INTERNAL_ERROR_STATUS;
        const serverError = status >= INTERNAL_ERROR_STATUS;
        const message = serverError ? GENERIC_ERROR_MESSAGE : err?.message || 'Request failed';

        const logContext = { err, status, method: req?.method, path: req?.path };
        if (serverError) context.logger?.error(logContext, 'Expandable Blocks API: request failed');
        else context.logger?.warn(logContext, 'Expandable Blocks API: request refused');

        res.status(status).json({
            error: { message, status }
        });
    };
};
