import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { Rider } from '../riders/schemas/rider.schema';
import { OtpChallenge } from './schemas/otp-challenge.schema';
import { OtpRateLimit } from './schemas/otp-rate-limit.schema';
import { OAuthVerifierService } from './services/oauth-verifier.service';
import { SmsOtpService } from './services/sms-otp.service';

function createAtomicMongooseCollectionDouble() {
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
        doc = { _id: `mock-${docs.length + 1}`, ...filter };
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

describe('AuthService', () => {
  let service: AuthService;
  let smsOtpService: SmsOtpService;
  let oauthVerifier: OAuthVerifierService;

  const mockRiderModel: any = function (dto: any) {
    this.email = dto.email;
    this.passwordHash = dto.passwordHash;
    this.fullName = dto.fullName;
    this.phone = dto.phone;
    this._id = 'mock-object-id';
    this.save = jest.fn().mockResolvedValue(this);
  };
  mockRiderModel.findOne = jest.fn();

  const mockJwtService = {
    sign: jest.fn().mockReturnValue('mock-jwt-token'),
    verify: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => ({
      JWT_SECRET: 'test-access-secret',
      JWT_REFRESH_SECRET: 'test-refresh-secret',
      JWT_EXPIRATION: '7d',
      JWT_REFRESH_EXPIRATION: '30d',
    } as Record<string, string>)[key]),
  };

  const otpChallengeModel = createAtomicMongooseCollectionDouble();
  const otpRateLimitModel = createAtomicMongooseCollectionDouble();

  beforeEach(async () => {
    mockRiderModel.findOne.mockReset();
    otpChallengeModel.docs.length = 0;
    otpRateLimitModel.docs.length = 0;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        OAuthVerifierService,
        SmsOtpService,
        {
          provide: getModelToken(Rider.name),
          useValue: mockRiderModel,
        },
        {
          provide: getModelToken(OtpChallenge.name),
          useValue: otpChallengeModel,
        },
        {
          provide: getModelToken(OtpRateLimit.name),
          useValue: otpRateLimitModel,
        },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    smsOtpService = module.get<SmsOtpService>(SmsOtpService);
    oauthVerifier = module.get<OAuthVerifierService>(OAuthVerifierService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should register a new rider with hashed password and return tokens', async () => {
    mockRiderModel.findOne.mockResolvedValue(null);

    const result = await service.register({
      email: 'alex@example.com',
      password: 'SecurePassword123!',
      fullName: 'Alex Vance',
      phone: '+1 555-019-2834',
    });

    expect(result).toBeDefined();
    expect(result.tokens.accessToken).toBe('mock-jwt-token');
    expect(result.rider.email).toBe('alex@example.com');
    expect(result.rider.fullName).toBe('Alex Vance');
  });

  it('should verify Google OAuth ID token cryptographically and login rider', async () => {
    mockRiderModel.findOne.mockResolvedValue(null);
    jest.spyOn(oauthVerifier, 'verifyGoogleIdToken').mockResolvedValue({
      email: 'verified.google@example.com',
      fullName: 'Google Rider Pro',
      sub: 'google-sub-12345',
      provider: 'google',
    });

    const result = await service.loginWithGoogleOAuth({
      idToken: 'valid-signed-google-id-token',
    });

    expect(result).toBeDefined();
    expect(result.rider.email).toBe('verified.google@example.com');
    expect(result.tokens.accessToken).toBe('mock-jwt-token');
  });

  it('should verify Apple OAuth Identity token and login rider', async () => {
    mockRiderModel.findOne.mockResolvedValue(null);
    jest.spyOn(oauthVerifier, 'verifyAppleIdentityToken').mockResolvedValue({
      email: 'apple.rider@privaterelay.appleid.com',
      fullName: 'Apple Rider',
      sub: 'apple-sub-67890',
      provider: 'apple',
    });

    const result = await service.loginWithAppleOAuth({
      identityToken: 'valid-signed-apple-identity-token',
      email: 'attacker-controlled@example.com',
    });

    expect(result).toBeDefined();
    expect(result.rider.email).toBe('apple.rider@privaterelay.appleid.com');
    expect(result.rider.email).not.toBe('attacker-controlled@example.com');
    expect(result.tokens.accessToken).toBe('mock-jwt-token');
  });

  it('should refresh a valid refresh token', async () => {
    mockRiderModel.findOne.mockResolvedValue({
      _id: 'mock-object-id',
      email: 'alex@example.com',
    });
    mockJwtService.verify.mockReturnValue({
      sub: 'mock-object-id',
      email: 'alex@example.com',
      type: 'refresh',
    });

    const result = await service.refresh('valid-refresh-token');

    expect(result.accessToken).toBe('mock-jwt-token');
    expect(result.refreshToken).toBe('mock-jwt-token');
    expect(mockJwtService.verify).toHaveBeenCalledWith(
      'valid-refresh-token',
      { secret: 'test-refresh-secret' },
    );
  });

  it('should reject an access token used as a refresh token', async () => {
    mockJwtService.verify.mockReturnValue({
      sub: 'mock-object-id',
      email: 'alex@example.com',
      type: 'access',
    });

    await expect(service.refresh('access-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('should reject Google OAuth without a verified ID token', async () => {
    await expect(
      service.loginWithGoogleOAuth({ email: 'unverified@example.com' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject Apple OAuth without a verified identity token', async () => {
    await expect(
      service.loginWithAppleOAuth({ email: 'unverified@example.com' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should deliver and verify real SMS OTP passkey via persistent challenge store without storing plaintext OTP', async () => {
    const testPhone = '+15550192834';
    const expectedCode = '482915';
    mockRiderModel.findOne.mockResolvedValue(null);
    jest.spyOn(smsOtpService as any, 'generateOtpCode').mockReturnValue(expectedCode);

    // 1. Request OTP
    const reqResult = await service.requestOtp(testPhone);
    expect(reqResult.success).toBe(true);
    expect(reqResult.otpRef).toContain('RIDEOS-OTP-');

    // Stored challenge in MongoDB must hold a SHA-256 hash and never plaintext OTP
    const storedRecord = await otpChallengeModel.findOne({ phone: testPhone });
    expect(storedRecord).toBeDefined();
    expect(storedRecord.codeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(storedRecord.codeHash).not.toContain(expectedCode);
    expect(JSON.stringify(storedRecord)).not.toContain(expectedCode);

    // 2. Verify with correct code
    const verifyResult = await service.verifyOtp(testPhone, expectedCode);
    expect(verifyResult.verified).toBe(true);
    expect(verifyResult.tokens.accessToken).toBe('mock-jwt-token');
    expect(verifyResult.rider.phone).toBe(testPhone);

    // 3. One-time passkey should be consumed
    await expect(service.verifyOtp(testPhone, expectedCode)).rejects.toThrow(UnauthorizedException);
  });

  it('should reject expired SMS OTP records', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    try {
      const testPhone = '+15550197777';
      await service.requestOtp(testPhone);

      jest.advanceTimersByTime(5 * 60 * 1000 + 1);

      await expect(
        service.verifyOtp(testPhone, '000000'),
      ).rejects.toThrow(UnauthorizedException);
    } finally {
      jest.useRealTimers();
    }
  });

  it('should invalidate an SMS OTP after three incorrect verification attempts', async () => {
    const testPhone = '+15550196666';
    await service.requestOtp(testPhone);

    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(
        service.verifyOtp(testPhone, '000000'),
      ).rejects.toThrow(UnauthorizedException);
    }

    await expect(
      service.verifyOtp(testPhone, '000000'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rate-limits the OTP request endpoint to three requests per minute', () => {
    const handler = AuthController.prototype.requestOtp;

    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(3);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
  });

  it('fails closed and purges stored OTP when Twilio delivery fails', async () => {
    const twilioPhone = '+15550195555';
    const originalEnv = { ...process.env };
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => 'Bad Gateway',
    } as unknown as Response);

    try {
      process.env.TWILIO_ACCOUNT_SID = 'AC_TEST_SID';
      process.env.TWILIO_AUTH_TOKEN = 'test_auth_token';
      process.env.TWILIO_FROM_PHONE = '+15550000000';

      await expect(service.requestOtp(twilioPhone)).rejects.toThrow(ServiceUnavailableException);
      expect(await otpChallengeModel.findOne({ phone: twilioPhone })).toBeNull();
    } finally {
      fetchSpy.mockRestore();
      process.env = originalEnv;
    }
  });

  it('should reject invalid SMS OTP code', async () => {
    const testPhone = '+15550198888';
    await service.requestOtp(testPhone);

    await expect(service.verifyOtp(testPhone, '000000')).rejects.toThrow(UnauthorizedException);
  });
});
