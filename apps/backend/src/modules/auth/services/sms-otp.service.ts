import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import { Model } from 'mongoose';
import {
  OtpChallenge,
  OtpChallengeDocument,
  OtpDeliveryProvider,
} from '../schemas/otp-challenge.schema';
import { OtpRateLimit, OtpRateLimitDocument } from '../schemas/otp-rate-limit.schema';

@Injectable()
export class SmsOtpService {
  private readonly logger = new Logger(SmsOtpService.name);
  private readonly OTP_TTL_MS = 5 * 60 * 1000;
  private readonly MAX_ATTEMPTS = 3;
  private readonly SEND_RATE_LIMIT = 3;
  private readonly SEND_RATE_WINDOW_MS = 60 * 1000;
  private readonly VERIFY_RATE_LIMIT = 10;
  private readonly VERIFY_RATE_WINDOW_MS = 60 * 1000;

  constructor(
    private readonly configService: ConfigService,
    @InjectModel(OtpChallenge.name)
    private readonly otpChallengeModel: Model<OtpChallengeDocument>,
    @InjectModel(OtpRateLimit.name)
    private readonly otpRateLimitModel: Model<OtpRateLimitDocument>,
  ) {}

  private normalizePhoneNumber(phone: string): string {
    if (!phone || typeof phone !== 'string') {
      throw new BadRequestException('Phone number in E.164 format is required (e.g. +15550192834)');
    }
    const compact = phone.trim().replace(/[\s\-()]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(compact)) {
      throw new BadRequestException(
        'Phone number must be a valid E.164 number (e.g. +15550192834)',
      );
    }
    return compact;
  }

  private getConfigValue(key: string): string | undefined {
    return this.configService.get<string>(key) || process.env[key];
  }

  private generateOtpCode(): string {
    return crypto.randomInt(100_000, 1_000_000).toString();
  }

  private hashOtp(phone: string, otpRef: string, salt: string, code: string): string {
    return crypto
      .createHash('sha256')
      .update(`${salt}:${phone}:${otpRef}:${code}`)
      .digest('hex');
  }

  private constantTimeEqualHex(aHex: string, bHex: string): boolean {
    if (!aHex || !bHex || aHex.length !== bHex.length) {
      return false;
    }
    const aBuf = Buffer.from(aHex, 'hex');
    const bBuf = Buffer.from(bHex, 'hex');
    if (aBuf.length === 0 || aBuf.length !== bBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(aBuf, bBuf);
  }

  private async enforceDistributedRateLimit(
    key: string,
    limit: number,
    windowMs: number,
    message: string,
  ): Promise<void> {
    const now = new Date();
    const nextExpiry = new Date(now.getTime() + windowMs);

    // Clear expired bucket before atomic increment so distributed windows roll cleanly even prior to TTL sweep.
    await this.otpRateLimitModel.deleteMany({
      key,
      expiresAt: { $lte: now },
    });

    const record = await this.otpRateLimitModel.findOneAndUpdate(
      { key },
      {
        $inc: { count: 1 },
        $setOnInsert: { key, expiresAt: nextExpiry },
      },
      { upsert: true, new: true },
    );

    if (record && record.count > limit) {
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private getTwilioCredentials(): {
    accountSid?: string;
    authToken?: string;
    fromPhone?: string;
    verifyServiceSid?: string;
  } {
    return {
      accountSid: this.getConfigValue('TWILIO_ACCOUNT_SID')?.trim(),
      authToken: this.getConfigValue('TWILIO_AUTH_TOKEN')?.trim(),
      fromPhone: this.getConfigValue('TWILIO_FROM_PHONE')?.trim(),
      verifyServiceSid: this.getConfigValue('TWILIO_VERIFY_SERVICE_SID')?.trim(),
    };
  }

  private async callTwilioFormEndpoint(
    url: string,
    params: Record<string, string>,
    accountSid: string,
    authToken: string,
    providerLabel: string,
    failureMessage: string,
    allowClientReject = false,
  ): Promise<{ ok: boolean; status: number; payload?: { status?: string; valid?: boolean } }> {
    const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    const body = new URLSearchParams(params).toString();

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(8000),
      });

      if (response.status >= 500 || (!response.ok && !allowClientReject)) {
        this.logger.error(`[${providerLabel}] Request failed with HTTP ${response.status}.`);
        throw new ServiceUnavailableException(failureMessage);
      }

      if (!response.ok) {
        return { ok: false, status: response.status };
      }

      let payload: { status?: string; valid?: boolean } | undefined;
      try {
        payload = (await response.json()) as { status?: string; valid?: boolean };
      } catch {
        payload = undefined;
      }
      return { ok: true, status: response.status, payload };
    } catch (err: unknown) {
      if (err instanceof ServiceUnavailableException) {
        throw err;
      }
      this.logger.error(
        `[${providerLabel}] Network/request failure (${err instanceof Error ? err.name : 'UnknownError'}).`,
      );
      throw new ServiceUnavailableException(failureMessage);
    }
  }

  private async sendViaTwilioVerify(
    normalizedPhone: string,
    accountSid: string,
    authToken: string,
    verifyServiceSid: string,
  ): Promise<void> {
    const url = `https://verify.twilio.com/v2/Services/${encodeURIComponent(verifyServiceSid)}/Verifications`;
    await this.callTwilioFormEndpoint(
      url,
      { To: normalizedPhone, Channel: 'sms' },
      accountSid,
      authToken,
      'Twilio Verify',
      'SMS verification delivery failed. Please try again later.',
    );
  }

  private async checkViaTwilioVerify(
    normalizedPhone: string,
    code: string,
    accountSid: string,
    authToken: string,
    verifyServiceSid: string,
  ): Promise<boolean> {
    const url = `https://verify.twilio.com/v2/Services/${encodeURIComponent(verifyServiceSid)}/VerificationCheck`;
    const result = await this.callTwilioFormEndpoint(
      url,
      { To: normalizedPhone, Code: code },
      accountSid,
      authToken,
      'Twilio Verify',
      'Verification provider unavailable. Please retry.',
      true,
    );
    return (
      result.ok &&
      (result.payload?.status === 'approved' || result.payload?.valid === true)
    );
  }

  private async sendViaTwilioSms(
    normalizedPhone: string,
    otpRef: string,
    code: string,
    accountSid: string,
    authToken: string,
    fromPhone: string,
  ): Promise<void> {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
    await this.callTwilioFormEndpoint(
      url,
      {
        To: normalizedPhone,
        From: fromPhone,
        Body: `Your RideOS AI verification code is ${code}. Valid for 5 minutes. Do not share. Ref: ${otpRef}`,
      },
      accountSid,
      authToken,
      'Twilio SMS',
      'SMS delivery failed. Please try again later.',
    );
  }

  /**
   * Generates or initiates a distributed OTP challenge stored atomically in MongoDB
   * and/or delivered via Twilio Verify / Twilio Programmable SMS.
   */
  async sendOtp(phone: string): Promise<{ success: boolean; message: string; otpRef: string }> {
    const normalizedPhone = this.normalizePhoneNumber(phone);

    await this.enforceDistributedRateLimit(
      `otp:send:${normalizedPhone}`,
      this.SEND_RATE_LIMIT,
      this.SEND_RATE_WINDOW_MS,
      'Too many OTP requests for this phone number. Please wait 60 seconds before retrying.',
    );

    const { accountSid, authToken, fromPhone, verifyServiceSid } = this.getTwilioCredentials();
    const environment = this.getConfigValue('NODE_ENV') || 'development';
    const otpRef = `RIDEOS-OTP-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;
    const expiresAt = new Date(Date.now() + this.OTP_TTL_MS);

    let provider: OtpDeliveryProvider;
    let salt = '';
    let codeHash = '';

    if (accountSid && authToken && verifyServiceSid) {
      await this.sendViaTwilioVerify(normalizedPhone, accountSid, authToken, verifyServiceSid);
      provider = 'twilio-verify';
      this.logger.log(`[Twilio Verify] Dispatched OTP challenge (Ref: ${otpRef})`);
    } else if (accountSid && authToken && fromPhone) {
      const code = this.generateOtpCode();
      try {
        await this.sendViaTwilioSms(normalizedPhone, otpRef, code, accountSid, authToken, fromPhone);
      } catch (err) {
        await this.otpChallengeModel.deleteMany({ phone: normalizedPhone });
        throw err;
      }
      provider = 'twilio-sms';
      salt = crypto.randomBytes(16).toString('hex');
      codeHash = this.hashOtp(normalizedPhone, otpRef, salt, code);
      this.logger.log(`[Twilio SMS] Dispatched hashed OTP challenge (Ref: ${otpRef})`);
    } else {
      if (environment === 'production') {
        await this.otpChallengeModel.deleteMany({ phone: normalizedPhone });
        throw new ServiceUnavailableException(
          'SMS verification provider is not configured for production.',
        );
      }
      const code = this.generateOtpCode();
      provider = 'dev-local';
      salt = crypto.randomBytes(16).toString('hex');
      codeHash = this.hashOtp(normalizedPhone, otpRef, salt, code);
      this.logger.log(`[SmsOtpService] Non-production OTP challenge issued (Ref: ${otpRef})`);
    }

    await this.otpChallengeModel.findOneAndUpdate(
      { phone: normalizedPhone },
      {
        $set: {
          phone: normalizedPhone,
          otpRef,
          provider,
          salt,
          codeHash,
          attempts: 0,
          maxAttempts: this.MAX_ATTEMPTS,
          consumed: false,
          expiresAt,
        },
        $unset: {
          consumedAt: '',
        },
      },
      { upsert: true, new: true },
    );

    return {
      success: true,
      message: `Verification code sent to ${normalizedPhone}`,
      otpRef,
    };
  }

  /**
   * Atomically verifies and consumes a single-use OTP challenge across Cloud Run instances.
   */
  async verifyOtp(phone: string, code: string): Promise<{ verified: boolean; phone: string }> {
    const normalizedPhone = this.normalizePhoneNumber(phone);
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    if (!cleanCode || !/^\d{4,10}$/.test(cleanCode)) {
      throw new BadRequestException('Phone number and valid numeric verification code are required');
    }

    await this.enforceDistributedRateLimit(
      `otp:verify:${normalizedPhone}`,
      this.VERIFY_RATE_LIMIT,
      this.VERIFY_RATE_WINDOW_MS,
      'Too many verification attempts. Please wait before retrying.',
    );

    const now = new Date();
    const challenge = await this.otpChallengeModel.findOne({
      phone: normalizedPhone,
      consumed: false,
    });

    if (!challenge) {
      throw new UnauthorizedException('Verification code has expired or was already used. Please request a new OTP.');
    }

    if (new Date(challenge.expiresAt).getTime() <= now.getTime()) {
      await this.otpChallengeModel.findOneAndUpdate(
        { _id: challenge._id, otpRef: challenge.otpRef, consumed: false },
        { $set: { consumed: true, consumedAt: now } },
      );
      throw new UnauthorizedException('Verification code has expired. Please request a new OTP.');
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      await this.otpChallengeModel.findOneAndUpdate(
        { _id: challenge._id, otpRef: challenge.otpRef, consumed: false },
        { $set: { consumed: true, consumedAt: now } },
      );
      throw new UnauthorizedException('Too many failed attempts. This OTP has been invalidated. Please request a new one.');
    }

    let isMatch = false;
    if (challenge.provider === 'twilio-verify') {
      const { accountSid, authToken, verifyServiceSid } = this.getTwilioCredentials();
      if (!accountSid || !authToken || !verifyServiceSid) {
        throw new ServiceUnavailableException('Twilio Verify credentials unavailable for challenge verification.');
      }
      isMatch = await this.checkViaTwilioVerify(
        normalizedPhone,
        cleanCode,
        accountSid,
        authToken,
        verifyServiceSid,
      );
    } else {
      const candidateHash = this.hashOtp(normalizedPhone, challenge.otpRef, challenge.salt, cleanCode);
      isMatch = this.constantTimeEqualHex(challenge.codeHash, candidateHash);
    }

    if (!isMatch) {
      const incremented = await this.otpChallengeModel.findOneAndUpdate(
        { _id: challenge._id, otpRef: challenge.otpRef, consumed: false },
        { $inc: { attempts: 1 } },
        { new: true },
      );

      const totalAttempts = incremented?.attempts ?? challenge.attempts + 1;
      if (totalAttempts >= challenge.maxAttempts) {
        await this.otpChallengeModel.findOneAndUpdate(
          { _id: challenge._id, otpRef: challenge.otpRef, consumed: false },
          { $set: { consumed: true, consumedAt: now } },
        );
        throw new UnauthorizedException('Invalid verification code. Maximum attempts exceeded.');
      }

      const remaining = challenge.maxAttempts - totalAttempts;
      throw new UnauthorizedException(
        `Invalid verification code. ${remaining} attempt(s) remaining.`,
      );
    }

    // Atomic single-use claim: only one concurrent caller can flip consumed: false -> true
    const atomicFilter: Record<string, any> = {
      _id: challenge._id,
      phone: normalizedPhone,
      otpRef: challenge.otpRef,
      consumed: false,
      expiresAt: { $gt: now },
      attempts: { $lt: this.MAX_ATTEMPTS },
    };
    if (challenge.provider !== 'twilio-verify') {
      atomicFilter.codeHash = challenge.codeHash;
    }

    const claimed = await this.otpChallengeModel.findOneAndUpdate(
      atomicFilter,
      { $set: { consumed: true, consumedAt: now } },
      { new: true },
    );

    if (!claimed) {
      throw new UnauthorizedException('Verification code has expired or was already used. Please request a new OTP.');
    }

    return {
      verified: true,
      phone: normalizedPhone,
    };
  }
}
