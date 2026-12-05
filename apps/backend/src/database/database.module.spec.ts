import { ConfigService } from '@nestjs/config';
import { Connection } from 'mongoose';
import { DatabaseModule } from './database.module';

describe('DatabaseModule Startup Warmup', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('skips eager background warmup inside test environment', () => {
    process.env.NODE_ENV = 'test';
    const openUri = jest.fn().mockResolvedValue(undefined);
    const mod = new DatabaseModule(
      { get: jest.fn().mockReturnValue('mongodb://127.0.0.1:27017/rideos') } as unknown as ConfigService,
      { readyState: 0, openUri } as unknown as Connection,
    );

    mod.onModuleInit();
    expect(openUri).not.toHaveBeenCalled();
  });

  it('triggers non-blocking openUri warmup in production when disconnected without throwing on failure', async () => {
    process.env.NODE_ENV = 'production';
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const openUri = jest.fn().mockRejectedValue(new Error('Atlas SRV timeout'));
    const mod = new DatabaseModule(
      {
        get: jest.fn((key: string) =>
          key === 'MONGO_URI' ? 'mongodb+srv://cluster.example.mongodb.net/rideos' : undefined,
        ),
      } as unknown as ConfigService,
      { readyState: 0, openUri } as unknown as Connection,
    );

    expect(() => mod.onModuleInit()).not.toThrow();
    expect(openUri).toHaveBeenCalledTimes(1);

    await new Promise((resolve) => setImmediate(resolve));
    expect(warnSpy).toHaveBeenCalledWith(
      '[MongoDB] Background startup warmup warning:',
      'Atlas SRV timeout',
    );
  });

  it('does not call openUri when connection is already connecting or connected', () => {
    process.env.NODE_ENV = 'production';
    const openUri = jest.fn().mockResolvedValue(undefined);
    const mod = new DatabaseModule(
      { get: jest.fn().mockReturnValue('mongodb://127.0.0.1:27017/rideos') } as unknown as ConfigService,
      { readyState: 2, openUri } as unknown as Connection,
    );

    mod.onModuleInit();
    expect(openUri).not.toHaveBeenCalled();
  });
});
