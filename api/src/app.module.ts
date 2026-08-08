import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { Target } from './targets/target.entity';
import { Trace } from './traces/trace.entity';
import { TargetsModule } from './targets/targets.module';
import { TracesModule } from './traces/traces.module';
import { ProxyModule } from './proxy/proxy.module';
import { RetentionModule } from './retention/retention.module';
import { EventsModule } from './events/events.module';
import { InsightsModule } from './insights/insights.module';
import { ReplayModule } from './replay/replay.module';
import { ApiKeyGuard } from './auth/api-key.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get<string>('DATABASE_URL'),
        entities: [Target, Trace],
        synchronize: true, // fine for local dev; swap for migrations before prod
      }),
    }),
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
  ],
  providers: [{ provide: APP_GUARD, useClass: ApiKeyGuard }],
})
export class AppModule {}
