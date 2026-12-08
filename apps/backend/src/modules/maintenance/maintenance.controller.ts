import { Controller, Get, Post, Body, Param, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { MaintenanceService } from './maintenance.service';
import { MaintenanceTaskType } from '@rideos/vehicle';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest, requireAuthenticatedUserId } from '../../core/auth/authenticated-user.util';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('maintenance')
export class MaintenanceController {
  constructor(private readonly maintenanceService: MaintenanceService) {}

  @Get('bike/:bikeId')
  async getLogs(@Req() req: AuthenticatedRequest, @Param('bikeId') bikeId: string) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.maintenanceService.getLogsForBike(bikeId, ownerId);
  }

  @Post('log')
  async logService(
    @Req() req: AuthenticatedRequest,
    @Body('bikeId') bikeId: string,
    @Body('taskType') taskType: MaintenanceTaskType,
    @Body('currentKm') currentKm: number,
    @Body('intervalKm') intervalKm?: number,
    @Body('notes') notes?: string,
  ) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.maintenanceService.logTask(
      bikeId,
      taskType,
      currentKm,
      intervalKm || 500,
      notes,
      ownerId,
    );
  }
}
