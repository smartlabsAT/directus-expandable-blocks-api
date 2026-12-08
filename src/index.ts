import { defineEndpoint } from '@directus/extensions-sdk';
import { ServiceFactory } from './factories/ServiceFactory';
import { DetailHandler } from './handlers/DetailHandler';
import { errorHandler } from './middleware/error-handler';
import { securityHeaders, corsMiddleware } from './middleware/security-headers';
import { rateLimitMiddleware } from './middleware/rate-limit';

/** Version reported by GET /health - keep in step with package.json */
const API_VERSION = '0.4.0';

// Explicit type: the inferred type points into the SDK's own copy of @directus/types, which a
// declaration cannot name (TS2883)
const endpoint: ReturnType<typeof defineEndpoint> = defineEndpoint({
    id: 'expandable-blocks-api',
    handler: (router: any, context: any) => {
        const serviceFactory = new ServiceFactory(context);
        const detailHandler = new DetailHandler(serviceFactory, context.logger);
        
        // Apply middleware
        router.use(corsMiddleware());
        router.use(securityHeaders());
        router.use(rateLimitMiddleware());
        
        // Routes
        router.get('/health', (_req: any, res: any) => {
            res.json({ 
                status: 'ok', 
                version: API_VERSION,
                description: 'Expandable Blocks API - Relation/Usage Tracking'
            });
        });
        
        router.post('/:collection/detail', (req: any, res: any, next: any) => {
            detailHandler.handle(req, res).catch(next);
        });
        
        // Error handler
        router.use(errorHandler(context));
    }
});

export default endpoint;
