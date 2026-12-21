import type { DialectAdapter } from '../dialect/dialect-adapter.js';
import type { QueryCompiler } from '../query-compiler/query-compiler.js';
import type { Log } from '../util/log.js';
import { type AbortableOperationOptions } from '../util/abort.js';
import type { DatabaseConnection } from './database-connection.js';
import type { Driver, TransactionSettings } from './driver.js';
/**
 * A small wrapper around {@link Driver} that makes sure the driver is
 * initialized before it is used, only initialized and destroyed
 * once etc.
 */
export declare class RuntimeDriver implements Driver {
    #private;
    constructor(driver: Driver, adapter: DialectAdapter, log: Log);
    /**
     * Initializes the driver.
     *
     * After calling this method the driver should be usable and `acquireConnection` etc.
     * methods should be callable.
     */
    init(options?: AbortableOperationOptions): Promise<void>;
    /**
     * Acquires a new connection from the pool.
     */
    acquireConnection(options?: AbortableOperationOptions): Promise<DatabaseConnection>;
    /**
     * Releases a connection back to the pool.
     */
    releaseConnection(connection: DatabaseConnection, options?: AbortableOperationOptions): Promise<void>;
    /**
     * Begins a transaction.
     */
    beginTransaction(connection: DatabaseConnection, settings: TransactionSettings): Promise<void>;
    /**
     * Commits a transaction.
     *
     * Implementations that can tell the database rolled back instead of committing
     * should throw {@link AbortedTransactionError} if the database reported no
     * error, or mark the database error with {@link markAsAbortedTransactionErrorOrThrow}
     * and rethrow it.
     *
     * Implementations that can tell the transaction is already committed (e.g. by
     * another library sharing the connection) should throw
     * {@link CommittedTransactionError}, or mark the error with
     * {@link markAsCommittedTransactionErrorOrThrow} and rethrow it.
     */
    commitTransaction(connection: DatabaseConnection): Promise<void>;
    /**
     * Rolls back a transaction.
     */
    rollbackTransaction(connection: DatabaseConnection): Promise<void>;
    savepoint(connection: DatabaseConnection, savepointName: string, compileQuery: QueryCompiler['compileQuery']): Promise<void>;
    rollbackToSavepoint(connection: DatabaseConnection, savepointName: string, compileQuery: QueryCompiler['compileQuery']): Promise<void>;
    releaseSavepoint(connection: DatabaseConnection, savepointName: string, compileQuery: QueryCompiler['compileQuery']): Promise<void>;
    /**
     * Destroys the driver and releases all resources.
     */
    destroy(options?: AbortableOperationOptions): Promise<void>;
}
