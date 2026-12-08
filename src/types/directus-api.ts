import type { Request, Response } from 'express';
import type { Knex } from 'knex';

// Directus Core Types
export interface Accountability {
    user?: string;
    role?: string;
    admin?: boolean;
    app?: boolean;
    permissions?: any[];
    [key: string]: any;
}

export interface Schema {
    collections: Record<string, any>;
    relations: any[];
    [key: string]: any;
}

export interface DirectusContext {
    services: {
        ItemsService: new (collection: string, options: {
            accountability: Accountability | null;
            schema: Schema;
            knex: Knex;
        }) => ItemsService;
        [key: string]: any;
    };
    database: Knex;
    logger: Logger;
    schema: Schema;
    [key: string]: any;
}

/** The Directus logger (pino): a message, or an object with structured context followed by the message */
export interface Logger {
    info(objOrMessage: unknown, ...args: unknown[]): void;
    warn(objOrMessage: unknown, ...args: unknown[]): void;
    error(objOrMessage: unknown, ...args: unknown[]): void;
    debug(objOrMessage: unknown, ...args: unknown[]): void;
}

export interface ItemsService {
    readOne(id: string | number, query?: any): Promise<any>;
    readMany(ids?: (string | number)[], query?: any): Promise<any[]>;
    readByQuery(query?: any): Promise<any[]>;
    create(data: any, opts?: any): Promise<any>;
    updateOne(id: string | number, data: any, opts?: any): Promise<any>;
    updateMany(ids: (string | number)[], data: any, opts?: any): Promise<any>;
    deleteOne(id: string | number): Promise<void>;
    deleteMany(ids: (string | number)[]): Promise<void>;
}

export interface DirectusRequest extends Request {
    accountability?: Accountability;
    schema?: Schema;
}

export type DirectusResponse = Response;

