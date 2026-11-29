import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { type DynamicModule, Global, Inject, Injectable, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { errorMessage, getLogger, type BaseConfig } from '@habitloop/common';
import { AnalyticsRepository } from './repository.js';
import { CREATE_TABLES, DYNAMO_CLIENT, DYNAMO_DOC, TABLE_NAME } from './tokens.js';

export interface DynamoModuleOptions {
  aws: BaseConfig['aws'];
  table: string;
  createTables: boolean;
}

export function createDynamoClient(aws: BaseConfig['aws']): DynamoDBClient {
  return new DynamoDBClient({
    region: aws.region,
    ...(aws.dynamoDbEndpoint ? { endpoint: aws.dynamoDbEndpoint } : {}),
  });
}

export function createDocumentClient(client: DynamoDBClient): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
}

/**
 * Creates the table (PK/SK strings, on-demand billing) and enables TTL on `ttl` when it does not exist yet.
 * Only used against DynamoDB Local (`DYNAMODB_CREATE_TABLES=true`); on AWS the table is provisioned by
 * Terraform and the task role has no `CreateTable` permission.
 */
export async function ensureTable(client: DynamoDBClient, tableName: string): Promise<void> {
  const logger = getLogger('TableBootstrap');
  try {
    await client.send(new DescribeTableCommand({ TableName: tableName }));
    return;
  } catch (err) {
    if ((err as { name?: string }).name !== 'ResourceNotFoundException') throw err;
  }
  try {
    await client.send(
      new CreateTableCommand({
        TableName: tableName,
        AttributeDefinitions: [
          { AttributeName: 'PK', AttributeType: 'S' },
          { AttributeName: 'SK', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'PK', KeyType: 'HASH' },
          { AttributeName: 'SK', KeyType: 'RANGE' },
        ],
        BillingMode: 'PAY_PER_REQUEST',
      }),
    );
  } catch (err) {
    // another instance may have created it between Describe and Create
    if ((err as { name?: string }).name !== 'ResourceInUseException') throw err;
  }
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
  try {
    await client.send(
      new UpdateTimeToLiveCommand({ TableName: tableName, TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true } }),
    );
  } catch (err) {
    logger.warning('Could not enable TTL on the analytics table (ignored)', { table: tableName, error: errorMessage(err) });
  }
  logger.info('Created DynamoDB table', { table: tableName });
}

@Injectable()
class TableBootstrap implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(DYNAMO_CLIENT) private readonly client: DynamoDBClient,
    @Inject(TABLE_NAME) private readonly table: string,
    @Inject(CREATE_TABLES) private readonly createTables: boolean,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.createTables) await ensureTable(this.client, this.table);
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }
}

/** Provides the DynamoDB document client, the table name and the repository application-wide. */
@Global()
@Module({})
export class DynamoModule {
  static forRoot(options: DynamoModuleOptions): DynamicModule {
    return {
      module: DynamoModule,
      providers: [
        { provide: DYNAMO_CLIENT, useFactory: () => createDynamoClient(options.aws) },
        { provide: DYNAMO_DOC, useFactory: (client: DynamoDBClient) => createDocumentClient(client), inject: [DYNAMO_CLIENT] },
        { provide: TABLE_NAME, useValue: options.table },
        { provide: CREATE_TABLES, useValue: options.createTables },
        AnalyticsRepository,
        TableBootstrap,
      ],
      exports: [AnalyticsRepository, DYNAMO_DOC, TABLE_NAME],
    };
  }
}
