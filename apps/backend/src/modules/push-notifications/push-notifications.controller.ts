import { Controller, Post, Delete, Body, HttpCode, HttpStatus, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { PushNotificationsService } from './push-notifications.service';
import { NotificationCategory } from '@rideos/notifications';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest, assertRiderOwnership } from '../../core/auth/authenticated-user.util';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('push-notifications')
export class PushNotificationsController {
  constructor(private readonly pushService: PushNotificationsService) {}

  @Post('token')
  @HttpCode(HttpStatus.OK)
  async registerToken(
    @Req() req: AuthenticatedRequest,
    @Body('riderId') riderId: string,
    @Body('token') token: string,
    @Body('platform') platform: 'android' | 'ios' | 'web' = 'android',
  ) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.pushService.registerDeviceToken(scopedRiderId, token, platform);
  }

  @Delete('token')
  @HttpCode(HttpStatus.OK)
  async unregisterToken(
    @Req() req: AuthenticatedRequest,
    @Body('riderId') riderId: string,
    @Body('token') token: string,
  ) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    const success = await this.pushService.unregisterDeviceToken(scopedRiderId, token);
    return { success };
  }

  @Post('send')
  @HttpCode(HttpStatus.OK)
  async send(
    @Req() req: AuthenticatedRequest,
    @Body('riderId') riderId: string,
    @Body('category') category: NotificationCategory,
    @Body('title') title: string,
    @Body('body') body: string,
    @Body('deepLinkUrl') deepLinkUrl?: string,
  ) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.pushService.sendNotification(scopedRiderId, category, title, body, deepLinkUrl);
  }

  @Post('alert/sos')
  @HttpCode(HttpStatus.OK)
  async sendSosAlert(
    @Req() req: AuthenticatedRequest,
    @Body('riderId') riderId: string,
    @Body('incidentType') incidentType: string,
    @Body('locationText') locationText: string,
    @Body('lat') lat: number,
    @Body('lng') lng: number,
  ) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.pushService.sendEmergencySosAlert(scopedRiderId, { incidentType, locationText, lat, lng });
  }

  @Post('alert/theft')
  @HttpCode(HttpStatus.OK)
  async sendTheftAlert(
    @Req() req: AuthenticatedRequest,
    @Body('riderId') riderId: string,
    @Body('vehicleName') vehicleName: string,
    @Body('alertReason') alertReason: string,
  ) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.pushService.sendTheftAlert(scopedRiderId, { name: vehicleName, alertReason });
  }
}

