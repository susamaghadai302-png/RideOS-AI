import { Controller, Post, Get, Body, Param, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CloudSyncService, BatchSyncPayload } from './cloud-sync.service';
import { SyncRideSessionPayloadDto } from './dto/sync-ride-payload.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AuthenticatedRequest,
  assertRiderOwnership,
  requireAuthenticatedUserId,
} from '../../core/auth/authenticated-user.util';

@ApiTags('Cloud Synchronization & Fleet Bridge')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('cloud-sync')
export class CloudSyncController {
  constructor(private readonly syncService: CloudSyncService) {}

  @Post('batch')
  @ApiOperation({ summary: 'Batch synchronize offline telemetry points and maintenance events' })
  async syncBatch(@Req() req: AuthenticatedRequest, @Body() payload: BatchSyncPayload) {
    const riderId = assertRiderOwnership(req, payload?.riderId);
    return this.syncService.processSync({ ...payload, riderId });
  }

  @Post('rides')
  @ApiOperation({ summary: 'Upload completed on-road ride session with cryptographic idempotency' })
  async syncRideSession(@Req() req: AuthenticatedRequest, @Body() dto: SyncRideSessionPayloadDto) {
    const riderId = assertRiderOwnership(req, dto?.riderId);
    return this.syncService.syncRideSession({ ...dto, riderId });
  }

  @Get('status')
  @ApiOperation({ summary: 'Get current rider cloud sync status and last upload timestamp' })
  async getStatus(@Req() req: AuthenticatedRequest) {
    const riderId = requireAuthenticatedUserId(req);
    return this.syncService.getSyncStatus(riderId);
  }

  @Get('rides/:riderId')
  @ApiOperation({ summary: 'List historical synced ride sessions for a rider' })
  async listRides(@Req() req: AuthenticatedRequest, @Param('riderId') riderId: string) {
    const scopedRiderId = assertRiderOwnership(req, riderId);
    return this.syncService.listSyncedSessions(scopedRiderId);
  }
}
