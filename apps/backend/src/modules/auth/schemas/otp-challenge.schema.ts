import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type OtpChallengeDocument = OtpChallenge & Document;

export type OtpDeliveryProvider = 'twilio-verify' | 'twilio-sms' | 'dev-local';

@Schema({ timestamps: true })
export class OtpChallenge {
  @Prop({ required: true, unique: true, index: true })
  phone: string;

  @Prop({ required: true })
  otpRef: string;

  @Prop({ required: true })
  provider: OtpDeliveryProvider;

  @Prop({ required: false, default: '' })
  salt: string;

  @Prop({ required: false, default: '' })
  codeHash: string;

  @Prop({ default: 0 })
  attempts: number;

  @Prop({ default: 3 })
  maxAttempts: number;

  @Prop({ default: false, index: true })
  consumed: boolean;

  @Prop({ required: false })
  consumedAt?: Date;

  @Prop({ required: true, index: { expireAfterSeconds: 0 } })
  expiresAt: Date;
}

export const OtpChallengeSchema = SchemaFactory.createForClass(OtpChallenge);
