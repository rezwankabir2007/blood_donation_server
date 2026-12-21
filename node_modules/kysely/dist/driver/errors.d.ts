/**
 * Thrown when attempting to use a transaction that the database has aborted,
 * or when committing rolls back without a database error.
 */
export declare class AbortedTransactionError extends Error {
    name: string;
    constructor(options?: ErrorOptions);
}
/**
 * Returns `true` if the error is an {@link AbortedTransactionError}, or a database
 * error marked with {@link markAsAbortedTransactionErrorOrThrow}.
 *
 * Recognizes errors created or marked by any copy of Kysely.
 */
export declare function isAbortedTransactionError(error: unknown): boolean;
/**
 * Marks a database error as having aborted the current transaction.
 *
 * For use in {@link DatabaseConnection} implementations when a failing query
 * ends the current transaction, so Kysely can mark the transaction as aborted.
 *
 * If the database rolls back without reporting an error, throw
 * {@link AbortedTransactionError} instead.
 *
 * Throws {@link AbortedTransactionError}, with the error as its `cause`, if the
 * error cannot be marked (e.g. it is frozen or not an object).
 */
export declare function markAsAbortedTransactionErrorOrThrow(error: unknown): void;
/**
 * Thrown when attempting to use a transaction that is already committed.
 */
export declare class CommittedTransactionError extends Error {
    name: string;
    constructor(options?: ErrorOptions);
}
/**
 * Returns `true` if the error is a {@link CommittedTransactionError}, or an
 * error marked with {@link markAsCommittedTransactionErrorOrThrow}.
 *
 * Recognizes errors created or marked by any copy of Kysely.
 */
export declare function isCommittedTransactionError(error: unknown): boolean;
/**
 * Marks an error as reporting that the current transaction is already
 * committed.
 *
 * For use in {@link DatabaseConnection} implementations when a failing query
 * or commit shows the current transaction was already committed (e.g. by
 * another library sharing the connection), so Kysely can mark the transaction
 * as committed.
 *
 * If there is no error to rethrow, throw {@link CommittedTransactionError}
 * instead.
 *
 * Throws {@link CommittedTransactionError}, with the error as its `cause`, if
 * the error cannot be marked (e.g. it is frozen or not an object).
 */
export declare function markAsCommittedTransactionErrorOrThrow(error: unknown): void;
