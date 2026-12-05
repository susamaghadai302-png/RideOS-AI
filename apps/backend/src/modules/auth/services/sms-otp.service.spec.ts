import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { OtpChallenge } from '../schemas/otp-challenge.schema';
import { OtpRateLimit } from '../schemas/otp-rate-limit.schema';
import { SmsOtpService } from './sms-otp.service';

function createSharedMongoModel() {
  const docs: any[] = [];
  const matches = (doc: any, filter: Record<string, any>) =>
    Object.entries(filter).every(([key, val]) => {
      if (val && typeof val === 'object' && !(val instanceof Date)) {
        if ('$gt' in val) return new Date(doc[key]).getTime() > new Date(val.$gt).getTime();
        if ('$lte' in val) return new Date(doc[key]).getTime() <= new Date(val.$lte).getTime();
        if ('$lt' in val) return Number(doc[key]) < Number(val.$lt);
      }
      return doc[key] === val;
    });

  return {
    docs,
    findOne: async (filter: Record<string, any>) => {
      const found = docs.find((d) => matches(d, filter));
      return found ? { ...found } : null;
    },
    deleteMany: async (filter: Record<string, any>) => {
      for (let i = docs.length - 1; i >= 0; i--) {
        if (matches(docs[i], filter)) docs.splice(i, 1);
      }
      return { deletedCount: 1 };
    },
    findOneAndUpdate: async (
      filter: Record<string, any>,
      update: Record<string, any>,
      options?: { upsert?: boolean; new?: boolean },
    ) => {
      let doc = docs.find((d) => matches(d, filter));
      if (!doc && options?.upsert) {
        doc = { _id: `doc-${docs.length + 1}`, ...filter };
        if (update.$setOnInsert) Object.assign(doc, update.$setOnInsert);
        docs.push(doc);
      }
      if (!doc) return null;
      if (update.$set) Object.assign(doc, update.$set);
      if (update.$unset) {
        for (const k of Object.keys(update.$unset)) {
          delete doc[k];
        }
      }
      if (update.$inc) {
        for (const [k, delta] of Object.entries(update.$inc)) {
          doc[k] = (doc[k] || 0) + Number(delta);
        }
      }
      return { ...doc };
    },
  };
}

describe('SmsOtpService (Distributed MongoDB + Twilio Verify)', () => {
  let sharedChallengeModel: ReturnType<typeof createSharedMongoModel>;
  let sharedRateLimitModel: ReturnType<typeof createSharedMongoModel>;
  let envMap: Record<string, string | undefined>;
  let serviceA: SmsOtpService;
  let serviceB: SmsOtpService;

  const createServiceInstance = async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SmsOtpService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => envMap[key]),
          },
        },
        {
          provide: getModelToken(OtpChallenge.name),
          useValue: sharedChallengeModel,
        },
        {
          provide: getModelToken(OtpRateLimit.name),
          useValue: sharedRateLimitModel,
        },
      ],
    }).compile();

    return module.get<SmsOtpService>(SmsOtpService);
  };

  beforeEach(async () => {
    sharedChallengeModel = createSharedMongoModel();
    sharedRateLimitModel = createSharedMongoModel();
    envMap = { NODE_ENV: 'test' };
    serviceA = await createServiceInstance();
    serviceB = await createServiceInstance();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('strictly validates E.164 phone numbers and rejects invalid formats', async () => {
    await expect(serviceA.sendOtp('5550192834')).rejects.toThrow(BadRequestException);
    await expect(serviceA.sendOtp('+0123456789')).rejects.toThrow(BadRequestException);
    await expect(serviceA.sendOtp('invalid-phone')).rejects.toThrow(BadRequestException);

    jest.spyOn(serviceA as any, 'generateOtpCode').mockReturnValue('135790');
    const sent = await serviceA.sendOtp('+1 (555) 019-2834');
    expect(sent.success).toBe(true);
    expect(sent.message).toContain('+15550192834');

    // Cross-instance verification using instance B against shared Mongo store
    const verified = await serviceB.verifyOtp('+15550192834', '135790');
    expect(verified).toEqual({ verified: true, phone: '+15550192834' });
  });

  it('never stores plaintext OTP or logs OTP codes, and fails closed in production without Twilio', async () => {
    const logSpy = jest.spyOn((serviceA as any).logger, 'log').mockImplementation(() => {});
    const otpSecret = '739204';
    jest.spyOn(serviceA as any, 'generateOtpCode').mockReturnValue(otpSecret);

    await serviceA.sendOtp('+14155550101');
    expect(JSON.stringify(sharedChallengeModel.docs)).not.toContain(otpSecret);
    for (const call of logSpy.mock.calls) {
      expect(String(call[0])).not.toContain(otpSecret);
    }

    envMap.NODE_ENV = 'production';
    await expect(serviceA.sendOtp('+14155550102')).rejects.toThrow(ServiceUnavailableException);
  });

  it('supports Twilio Verify delivery, verification, failed delivery cleanup, and replay protection', async () => {
    envMap = {
      NODE_ENV: 'production',
      TWILIO_ACCOUNT_SID: 'AC_VERIFY_TEST',
      TWILIO_AUTH_TOKEN: 'verify_secret_token',
      TWILIO_VERIFY_SERVICE_SID: 'VA_SERVICE_TEST',
    };

    const fetchSpy = jest.spyOn(global, 'fetch');

    // Failed Twilio Verify dispatch must fail closed and leave zero active challenges
    fetchSpy.mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({ message: 'Service Unavailable' }),
    } as unknown as Response);

    await expect(serviceA.sendOtp('+14155550199')).rejects.toThrow(ServiceUnavailableException);
    expect(await sharedChallengeModel.findOne({ phone: '+14155550199', consumed: false })).toBeNull();

    // Successful Twilio Verify dispatch on instance A
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ sid: 'VE12345', status: 'pending' }),
    } as unknown as Response);

    const dispatched = await serviceA.sendOtp('+14155550199');
    expect(dispatched.success).toBe(true);
    expect(sharedChallengeModel.docs[0].provider).toBe('twilio-verify');
    expect(sharedChallengeModel.docs[0].codeHash).toBe('');

    // Wrong code check on instance B increments attempts without consuming below threshold
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ status: 'pending', valid: false }),
    } as unknown as Response);

    await expect(serviceB.verifyOtp('+14155550199', '999999')).rejects.toThrow(UnauthorizedException);
    expect(sharedChallengeModel.docs[0].attempts).toBe(1);

    // Valid VerificationCheck approved on instance B
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ status: 'approved', valid: true }),
    } as unknown as Response);

    const ok = await serviceB.verifyOtp('+14155550199', '246810');
    expect(ok).toEqual({ verified: true, phone: '+14155550199' });

    // Replay with the same code must fail immediately
    await expect(serviceA.verifyOtp('+14155550199', '246810')).rejects.toThrow(UnauthorizedException);
  });

  it('rejects expired OTP codes and caps brute-force attempts at 3', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-05T00:00:00.000Z'));

    jest.spyOn(serviceA as any, 'generateOtpCode').mockReturnValue('654321');
    await serviceA.sendOtp('+14155550111');

    jest.advanceTimersByTime(5 * 60 * 1000 + 1);
    await expect(serviceB.verifyOtp('+14155550111', '654321')).rejects.toThrow(UnauthorizedException);

    // Issue fresh code & exhaust 3 failed attempts
    await serviceA.sendOtp('+14155550112');
    await expect(serviceB.verifyOtp('+14155550112', '000001')).rejects.toThrow('2 attempt(s) remaining');
    await expect(serviceA.verifyOtp('+14155550112', '000002')).rejects.toThrow('1 attempt(s) remaining');
    await expect(serviceB.verifyOtp('+14155550112', '000003')).rejects.toThrow('Maximum attempts exceeded');
    await expect(serviceA.verifyOtp('+14155550112', '654321')).rejects.toThrow(UnauthorizedException);
  });

  it('enforces distributed rate limits across instances without Redis', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-05T01:00:00.000Z'));

    const targetPhone = '+14155550155';
    await serviceA.sendOtp(targetPhone);
    await serviceB.sendOtp(targetPhone);
    await serviceA.sendOtp(targetPhone);

    // 4th request across another Cloud Run instance within 60s must reject with HTTP 429
    try {
      await serviceB.sendOtp(targetPhone);
      throw new Error('Expected rate limit error');
    } catch (err: any) {
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    }

    // Window rolls after 60s
    jest.advanceTimersByTime(60_001);
    const resetSend = await serviceB.sendOtp(targetPhone);
    expect(resetSend.success).toBe(true);
  });

  it('allows exactly one caller to succeed under concurrent Promise.all verification', async () => {
    jest.spyOn(serviceA as any, 'generateOtpCode').mockReturnValue('888999');
    await serviceA.sendOtp('+14155550177');

    const attempts = await Promise.allSettled([
      serviceA.verifyOtp('+14155550177', '888999'),
      serviceB.verifyOtp('+14155550177', '888999'),
      serviceA.verifyOtp('+14155550177', '888999'),
      serviceB.verifyOtp('+14155550177', '888999'),
      serviceA.verifyOtp('+14155550177', '888999'),
    ]);

    const fulfilled = attempts.filter((r) => r.status === 'fulfilled');
    const rejected = attempts.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    for (const rej of rejected) {
      expect((rej as PromiseRejectedResult).reason).toBeInstanceOf(UnauthorizedException);
    }
  });
});
