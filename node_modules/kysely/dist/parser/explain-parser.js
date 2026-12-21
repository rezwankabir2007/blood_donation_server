/// <reference types="./explain-parser.d.ts" />
export const EXPLAIN_FORMATS = [
    'text',
    'xml',
    'json',
    'yaml',
    'traditional',
    'tree',
];
export function parseExplainFormat(format) {
    if (format === undefined || EXPLAIN_FORMATS.includes(format)) {
        return format;
    }
    throw new Error(`invalid ExplainFormat ${format}`);
}
