import { Controller, Get, Param, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { RideHistoryService } from './ride_history.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest, assertRiderOwnership } from '../../core/auth/authenticated-user.util';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('ride-history')
export class RideHistoryController {
  constructor(private readonly rideHistoryService: RideHistoryService) {}

  @Get('rider/:riderId')
  async getRiderHistory(@Req() req: AuthenticatedRequest, @Param('riderId') riderId: string) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.rideHistoryService.getHistoryForRider(scopedRiderId);
  }
}
