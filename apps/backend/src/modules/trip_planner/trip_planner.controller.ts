import { Controller, Post, Body, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { TripPlannerService } from './trip_planner.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest, requireAuthenticatedUserId } from '../../core/auth/authenticated-user.util';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('trip-planner')
export class TripPlannerController {
  constructor(private readonly tripPlannerService: TripPlannerService) {}

  @Post('generate')
  async generatePlan(
    @Req() req: AuthenticatedRequest,
    @Body('title') title: string,
    @Body('originLat') originLat: number,
    @Body('originLng') originLng: number,
    @Body('destLat') destLat: number,
    @Body('destLng') destLng: number,
  ) {
    requireAuthenticatedUserId(req);
    return this.tripPlannerService.generateTouringPlan(
      title || 'Pacific Coast Touring',
      originLat || 37.7749,
      originLng || -122.4194,
      destLat || 34.0522,
      destLng || -118.2437,
    );
  }
}
