import { describe, it, expect, vi } from 'vitest';
import { errorHandler } from '../src/middleware/error-handler';

function run(error: unknown) {
    const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const response = { status: vi.fn(() => response), json: vi.fn() };
    errorHandler({ logger })(error, { method: 'POST', path: '/block_text/detail' }, response, vi.fn());
    return { logger, response, body: response.json.mock.calls[0]?.[0] };
}

describe('errorHandler', () => {
    it('answers a server error with a generic message and logs it with context', () => {
        const error = new Error("insert into \"x\" values ('secret-binding')");
        const { logger, response, body } = run(error);

        expect(response.status).toHaveBeenCalledWith(500);
        expect(body).toEqual({ error: { message: 'An unexpected error occurred', status: 500 } });
        expect(JSON.stringify(body)).not.toContain('secret-binding');
        expect(logger.error).toHaveBeenCalledWith(
            expect.objectContaining({ err: error, method: 'POST', path: '/block_text/detail' }),
            expect.any(String)
        );
    });

    it('answers a status outside 400-599 as a server error', () => {
        for (const status of [0, 302, 600]) {
            const error = Object.assign(new Error('internal detail'), { status });
            const { response, body } = run(error);
            expect(response.status).toHaveBeenCalledWith(500);
            expect(body).toEqual({ error: { message: 'An unexpected error occurred', status: 500 } });
        }
    });

    it('keeps the message of a client error', () => {
        const error = Object.assign(new Error("You don't have permission to access this."), { status: 403 });
        const { response, body } = run(error);

        expect(response.status).toHaveBeenCalledWith(403);
        expect(body).toEqual({ error: { message: "You don't have permission to access this.", status: 403 } });
    });
});
