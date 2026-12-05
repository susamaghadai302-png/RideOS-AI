import { Module, Global, OnModuleInit, Optional } from '@nestjs/common';
import { MongooseModule, InjectConnection } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Connection } from 'mongoose';
import { RedisProvider, REDIS_CLIENT } from './redis.provider';
import { TimescaleProvider, TIMESCALE_POOL } from './timescale.provider';

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>('MONGO_URI', 'mongodb://localhost:27017/rideos'),
        lazyConnection: true,
        serverSelectionTimeoutMS: Number(configService.get('MONGO_SERVER_SELECTION_TIMEOUT_MS') || 15000),
        connectTimeoutMS: Number(configService.get('MONGO_CONNECT_TIMEOUT_MS') || 15000),
        connectionFactory: (connection: Connection) => {
          connection.on('error', (err: any) => {
            console.warn('[MongoDB] Connection warning (database unavailable):', err?.message || err);
          });
          connection.on('connected', () => {
            console.log('[MongoDB] Connected successfully to database');
          });
          return connection;
        },
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [RedisProvider, TimescaleProvider],
  exports: [REDIS_CLIENT, TIMESCALE_POOL, MongooseModule],
})
export class DatabaseModule implements OnModuleInit {
  constructor(
    private readonly configService: ConfigService,
    @Optional() @InjectConnection() private readonly mongoConnection?: Connection,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || !this.mongoConnection) {
      return;
    }

    const uri = this.configService.get<string>('MONGO_URI');
    if (uri && this.mongoConnection.readyState === 0) {
      // Begin MongoDB TLS + SRV handshake immediately on boot without blocking port binding.
      void this.mongoConnection
        .openUri(uri, {
          serverSelectionTimeoutMS: Number(
            this.configService.get('MONGO_SERVER_SELECTION_TIMEOUT_MS') || 15000,
          ),
          connectTimeoutMS: Number(
            this.configService.get('MONGO_CONNECT_TIMEOUT_MS') || 15000,
          ),
        })
        .catch((err: any) => {
          console.warn('[MongoDB] Background startup warmup warning:', err?.message || err);
        });
    }
  }
}
