import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { TargetsModule } from './targets/targets.module';
import { TracesModule } from './traces/traces.module';
import { ProxyModule } from './proxy/proxy.module';
import { RetentionModule } from './retention/retention.module';
import { EventsModule } from './events/events.module';
import { buildDataSourceOptions } from './db/data-source';
import { HealthModule } from './health/health.module';
import { IngestModule } from './ingest/ingest.module';
import { InsightsModule } from './insights/insights.module';
import { ReplayModule } from './replay/replay.module';
import { ApiKeyGuard } from './auth/api-key.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // See db/data-source.ts: the same options the TypeORM CLI uses, so a
    // migration is generated against the schema that actually runs.
    TypeOrmModule.forRoot(buildDataSourceOptions()),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: Number(config.get('REDIS_PORT', 6379)),
        },
      }),
    }),
    EventsModule,
    TargetsModule,
    TracesModule,
    ProxyModule,
    RetentionModule,
    InsightsModule,
    ReplayModule,
    HealthModule,
    IngestModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ApiKeyGuard }],
})
export class AppModule {}
