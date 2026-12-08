import { Controller, Get, Param, UseGuards, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AuthenticatedRequest,
  assertRiderOwnership,
  requireAuthenticatedUserId,
} from '../../core/auth/authenticated-user.util';

@ApiTags('Fleet Analytics & Rider Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('score/:riderId')
  @ApiOperation({ summary: 'Get single rider performance and safety score' })
  async getScore(@Req() req: AuthenticatedRequest, @Param('riderId') riderId: string) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.analyticsService.getRiderScore(scopedRiderId);
  }

  @Get('fleet')
  @ApiOperation({ summary: 'Get aggregated fleet metrics, distance trends, and recent ride timeline' })
  async getFleetSummary(@Req() req: AuthenticatedRequest) {
    const riderId = requireAuthenticatedUserId(req);
    return this.analyticsService.getFleetSummary(riderId);
  }
}
