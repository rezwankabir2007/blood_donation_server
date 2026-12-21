import { JoinNode, type JoinType } from '../operation-node/join-node.js';
import type { JoinBuilder } from '../query-builder/join-builder.js';
import type { AnyColumn, AnyColumnWithTable, DrainOuterGeneric, Nullable } from '../util/type-utils.js';
import { type From, type FromTables } from './table-parser.js';
export type JoinReferenceExpression<DB, TB extends keyof DB, TE> = DrainOuterGeneric<AnyJoinColumn<DB, TB, TE> | AnyJoinColumnWithTable<DB, TB, TE>>;
export type JoinCallbackExpression<DB, TB extends keyof DB, TE> = (join: JoinBuilder<From<DB, TE>, FromTables<DB, TB, TE>>) => JoinBuilder<any, any>;
type AnyJoinColumn<DB, TB extends keyof DB, TE> = AnyColumn<From<DB, TE>, FromTables<DB, TB, TE>>;
type AnyJoinColumnWithTable<DB, TB extends keyof DB, TE> = AnyColumnWithTable<From<DB, TE>, FromTables<DB, TB, TE>>;
export declare function parseJoin(joinType: JoinType, args: any[]): JoinNode;
/**
 * Makes the tables in `TB` nullable and shadows table `A` in `DB` with row
 * type `R`, or adds it when `DB` has no table named `A`.
 */
export type NullifyTablesAndShadowWith<DB, TB extends keyof DB, A extends keyof any, R> = {
    [C in keyof DB | A]: C extends A ? R : C extends TB ? Nullable<DB[C]> : C extends keyof DB ? DB[C] : never;
};
export {};
