/** Injection token of the low-level `DynamoDBClient` (table administration only). */
export const DYNAMO_CLIENT = Symbol('HL_ANALYTICS_DYNAMO_CLIENT');
/** Injection token of the `DynamoDBDocumentClient`. */
export const DYNAMO_DOC = Symbol('HL_ANALYTICS_DYNAMO_DOC');
/** Injection token of the table name (`DYNAMODB_TABLE`). */
export const TABLE_NAME = Symbol('HL_ANALYTICS_TABLE_NAME');
/** Injection token of the `DYNAMODB_CREATE_TABLES` flag. */
export const CREATE_TABLES = Symbol('HL_ANALYTICS_CREATE_TABLES');
