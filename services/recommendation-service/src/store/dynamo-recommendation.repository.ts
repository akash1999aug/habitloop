import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  ConditionalCheckFailedException,
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ResourceInUseException,
  ResourceNotFoundException,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { getLogger } from '@habitloop/common';
import type { StoredRecommendation } from '../recommendations/model.js';
import { RecommendationRepository, type ListFilter, type SaveOptions } from './recommendation.repository.js';

export interface DynamoRepositoryOptions {
  table: string;
  region: string;
  /** Endpoint override for DynamoDB Local (unset on AWS). */
  endpoint?: string;
  /** Create the table (and enable TTL) on start-up. */
  createTables: boolean;
}

/** `T#<tenant>#U#<user>` - every item of a user shares this partition key. */
export const userPartition = (tenantId: string, userId: string): string => `T#${tenantId}#U#${userId}`;
export const recommendationSort = (id: string): string => `R#${id}`;
export const eventPartition = (consumer: string, eventId: string): string => `EVT#${consumer}#${eventId}`;

type Item = StoredRecommendation & { PK: string; SK: string };

/**
 * Single-table layout of `habitloop-recommendations`:
 *
 *   recommendation   PK `T#<tenant>#U#<user>`            SK `R#<recommendationId>`   (RecommendationDto + tenantId, userId, fingerprint, ttl)
 *   processed event  PK `EVT#<consumer>#<eventId>`       SK `EVT`                    (ttl = 30 days)
 */
export class DynamoRecommendationRepository extends RecommendationRepository implements OnModuleInit, OnModuleDestroy {
  private readonly logger = getLogger('DynamoRecommendationRepository');
  private readonly client: DynamoDBClient;
  private readonly doc: DynamoDBDocumentClient;

  constructor(private readonly options: DynamoRepositoryOptions) {
    super();
    this.client = new DynamoDBClient({ region: options.region, ...(options.endpoint ? { endpoint: options.endpoint } : {}) });
    this.doc = DynamoDBDocumentClient.from(this.client, { marshallOptions: { removeUndefinedValues: true } });
  }

  async onModuleInit(): Promise<void> {
    if (this.options.createTables) await this.ensureTable();
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  async get(tenantId: string, userId: string, id: string): Promise<StoredRecommendation | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.options.table,
        Key: { PK: userPartition(tenantId, userId), SK: recommendationSort(id) },
        ConsistentRead: true,
      }),
    );
    return res.Item ? strip(res.Item as Item) : null;
  }

  async list(tenantId: string, userId: string, filter: ListFilter = {}): Promise<StoredRecommendation[]> {
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = { ':pk': userPartition(tenantId, userId), ':sk': 'R#' };
    const conditions: string[] = [];
    if (filter.status) {
      names['#status'] = 'status';
      values[':status'] = filter.status;
      conditions.push('#status = :status');
    }
    if (filter.activityId) {
      values[':activityId'] = filter.activityId;
      conditions.push('activityId = :activityId');
    }
    const input: QueryCommandInput = {
      TableName: this.options.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: values,
      ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
      ...(conditions.length ? { FilterExpression: conditions.join(' AND ') } : {}),
      ConsistentRead: true,
    };
    const items: StoredRecommendation[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await this.doc.send(new QueryCommand({ ...input, ExclusiveStartKey: startKey }));
      for (const item of res.Items ?? []) items.push(strip(item as Item));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return items;
  }

  async save(rec: StoredRecommendation, opts: SaveOptions = {}): Promise<boolean> {
    const item: Item = { PK: userPartition(rec.tenantId, rec.userId), SK: recommendationSort(rec.id), ...rec };
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.options.table,
          Item: item,
          ...(opts.ifStatus
            ? {
                ConditionExpression: '#status = :expected',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: { ':expected': opts.ifStatus },
              }
            : {}),
        }),
      );
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) return false;
      throw err;
    }
  }

  async isEventProcessed(consumer: string, eventId: string): Promise<boolean> {
    const res = await this.doc.send(
      new GetCommand({ TableName: this.options.table, Key: { PK: eventPartition(consumer, eventId), SK: 'EVT' } }),
    );
    return res.Item !== undefined;
  }

  async markEventProcessed(consumer: string, eventId: string, ttlEpochSeconds: number): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.options.table,
        Item: { PK: eventPartition(consumer, eventId), SK: 'EVT', ttl: ttlEpochSeconds },
      }),
    );
  }

  async ping(): Promise<void> {
    await this.client.send(new DescribeTableCommand({ TableName: this.options.table }));
  }

  /** Local development: create the table when missing and try to enable TTL (DynamoDB Local may not support it). */
  private async ensureTable(): Promise<void> {
    const TableName = this.options.table;
    try {
      await this.client.send(new DescribeTableCommand({ TableName }));
    } catch (err) {
      if (!(err instanceof ResourceNotFoundException)) throw err;
      try {
        await this.client.send(
          new CreateTableCommand({
            TableName,
            BillingMode: 'PAY_PER_REQUEST',
            AttributeDefinitions: [
              { AttributeName: 'PK', AttributeType: 'S' },
              { AttributeName: 'SK', AttributeType: 'S' },
            ],
            KeySchema: [
              { AttributeName: 'PK', KeyType: 'HASH' },
              { AttributeName: 'SK', KeyType: 'RANGE' },
            ],
          }),
        );
        this.logger.info('DynamoDB table created', { table: TableName });
      } catch (createErr) {
        if (!(createErr instanceof ResourceInUseException)) throw createErr; // another instance won the race
      }
      await waitUntilTableExists({ client: this.client, maxWaitTime: 30 }, { TableName });
    }
    try {
      await this.client.send(
        new UpdateTimeToLiveCommand({ TableName, TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true } }),
      );
    } catch (err) {
      this.logger.debug(`TTL not enabled on ${TableName}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function strip(item: Item): StoredRecommendation {
  const { PK: _pk, SK: _sk, ...rest } = item;
  return rest;
}
