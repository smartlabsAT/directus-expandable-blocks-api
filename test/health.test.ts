import { describe, it, expect, vi } from 'vitest';
import endpoint from '../src/index';
import { requireUser } from '../src/middleware/require-user';

/** Registers the endpoint on a router stand-in that records every registration in order */
function register() {
    const registrations: Array<{ method: 'use' | 'get' | 'post'; args: unknown[] }> = [];
    const record = (method: 'use' | 'get' | 'post') => vi.fn((...args: unknown[]) => {
        registrations.push({ method, args });
    });
    const mockRouter = { use: record('use'), get: record('get'), post: record('post') };
    const mockContext = {
        services: {},
        database: {},
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        schema: {}
    };
    (endpoint as any).handler(mockRouter, mockContext);
    return registrations;
}

function createResponse() {
    const response = { status: vi.fn(() => response), json: vi.fn() };
    return response;
}

describe('Health Endpoint', () => {
    it('should return health status', () => {
        const healthCall = register().find((call) => call.method === 'get' && call.args[0] === '/health');
        expect(healthCall).toBeDefined();

        const healthHandler = healthCall!.args[1] as (req: unknown, res: unknown) => void;
        const mockRes = { json: vi.fn() };
        healthHandler({}, mockRes);

        // Public: tells nothing beyond status and version
        expect(mockRes.json).toHaveBeenCalledWith({ status: 'ok', version: '0.4.0' });
    });
});

describe('Authentication', () => {
    it('requires a user for every route after /health', () => {
        const registrations = register();
        const health = registrations.findIndex((call) => call.method === 'get' && call.args[0] === '/health');
        const auth = registrations.findIndex((call) => call.method === 'use' && call.args[0] === requireUser);
        const detail = registrations.findIndex((call) => call.method === 'post' && call.args[0] === '/:collection/detail');

        expect(health).toBeGreaterThanOrEqual(0);
        expect(auth).toBeGreaterThan(health);
        expect(detail).toBeGreaterThan(auth);
    });

    it('refuses a request of the public role (no user) and one without accountability', () => {
        for (const accountability of [{ user: null, role: null, roles: [], admin: false, app: false }, undefined]) {
            const response = createResponse();
            const next = vi.fn();
            requireUser({ accountability } as any, response as any, next);
            expect(next).not.toHaveBeenCalled();
            expect(response.status).toHaveBeenCalledWith(403);
            expect(response.json).toHaveBeenCalledWith({ error: 'Forbidden', details: "You don't have permission to access this." });
        }
    });

    it('lets a request of a user through', () => {
        const response = createResponse();
        const next = vi.fn();
        requireUser({ accountability: { user: 'user-1', role: 'role-1', admin: false } } as any, response as any, next);
        expect(next).toHaveBeenCalledOnce();
        expect(response.status).not.toHaveBeenCalled();
    });
});
