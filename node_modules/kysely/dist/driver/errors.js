/// <reference types="./errors.d.ts" />
import { isObject, isString } from '../util/object-utils.js';
const ABORTED_TRANSACTION_ERROR_PROPERTY = Symbol.for('kysely.AbortedTransactionError');
/**
 * Thrown when attempting to use a transaction that the database has aborted,
 * or when committing rolls back without a database error.
 */
export class AbortedTransactionError extends Error {
    name = 'AbortedTransactionError';
    constructor(options) {
        super(withCauseMessage('Transaction was aborted', options), options);
        markAsAbortedTransactionErrorOrThrow(this);
    }
}
/**
 * Returns `true` if the error is an {@link AbortedTransactionError}, or a database
 * error marked with {@link markAsAbortedTransactionErrorOrThrow}.
 *
 * Recognizes errors created or marked by any copy of Kysely.
 */
export function isAbortedTransactionError(error) {
    return isMarked(error, ABORTED_TRANSACTION_ERROR_PROPERTY);
}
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
export function markAsAbortedTransactionErrorOrThrow(error) {
    mark(error, ABORTED_TRANSACTION_ERROR_PROPERTY, AbortedTransactionError);
}
const COMMITTED_TRANSACTION_ERROR_PROPERTY = Symbol.for('kysely.CommittedTransactionError');
/**
 * Thrown when attempting to use a transaction that is already committed.
 */
export class CommittedTransactionError extends Error {
    name = 'CommittedTransactionError';
    constructor(options) {
        super(withCauseMessage('Transaction is already committed', options), options);
        markAsCommittedTransactionErrorOrThrow(this);
    }
}
/**
 * Returns `true` if the error is a {@link CommittedTransactionError}, or an
 * error marked with {@link markAsCommittedTransactionErrorOrThrow}.
 *
 * Recognizes errors created or marked by any copy of Kysely.
 */
export function isCommittedTransactionError(error) {
    return isMarked(error, COMMITTED_TRANSACTION_ERROR_PROPERTY);
}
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
export function markAsCommittedTransactionErrorOrThrow(error) {
    mark(error, COMMITTED_TRANSACTION_ERROR_PROPERTY, CommittedTransactionError);
}
function withCauseMessage(message, options) {
    const cause = options?.cause;
    return isObject(cause) && isString(cause.message)
        ? `${message}: ${cause.message}`
        : message;
}
function isMarked(error, property) {
    return isObject(error) && property in error;
}
function mark(error, property, ErrorClass) {
    if (!isObject(error) || !Object.isExtensible(error)) {
        throw new ErrorClass({ cause: error });
    }
    Object.defineProperty(error, property, { value: true });
}
