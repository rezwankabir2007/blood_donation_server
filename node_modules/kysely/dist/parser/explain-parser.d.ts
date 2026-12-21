import type { ArrayItemType } from '../util/type-utils.js';
export declare const EXPLAIN_FORMATS: readonly ['text', 'xml', 'json', 'yaml', 'traditional', 'tree'];
export type ExplainFormat = ArrayItemType<typeof EXPLAIN_FORMATS>;
export declare function parseExplainFormat(format: ExplainFormat | undefined): ExplainFormat | undefined;
