import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type OtpRateLimitDocument = OtpRateLimit & Document;

@Schema({ timestamps: true })
export class OtpRateLimit {
  @Prop({ required: true, unique: true, index: true })
  key: string;

  @Prop({ required: true, default: 1 })
  count: number;

  @Prop({ required: true, index: { expireAfterSeconds: 0 } })
  expiresAt: Date;
}

export const OtpRateLimitSchema = SchemaFactory.createForClass(OtpRateLimit);
