import { Controller, Get, Post, Delete, Body, Param, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { DigitalTwinService } from './digital_twin.service';
import { ReconstructDigitalTwinDto, SaveDigitalTwinDto } from './dto/digital_twin.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest, requireAuthenticatedUserId } from '../../core/auth/authenticated-user.util';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('digital-twin')
export class DigitalTwinController {
  constructor(private readonly digitalTwinService: DigitalTwinService) {}

  @Post('reconstruct')
  async reconstruct(@Req() req: AuthenticatedRequest, @Body() dto: ReconstructDigitalTwinDto) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.digitalTwinService.reconstruct(dto, ownerId);
  }

  @Post('save')
  async save(@Req() req: AuthenticatedRequest, @Body() dto: SaveDigitalTwinDto) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.digitalTwinService.save(dto, ownerId);
  }

  @Get(':id')
  async getById(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.digitalTwinService.getById(id, ownerId);
  }

  @Delete(':id')
  async delete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.digitalTwinService.delete(id, ownerId);
  }

  @Post('privacy/purge-photos/:twinId')
  async purgePhotos(@Req() req: AuthenticatedRequest, @Param('twinId') twinId: string) {
    const ownerId = requireAuthenticatedUserId(req);
    return this.digitalTwinService.purgePhotos(twinId, ownerId);
  }
}
