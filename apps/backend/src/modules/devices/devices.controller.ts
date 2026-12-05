import { Controller, Get, Post, Body, Param, UseGuards, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { DevicesService } from './devices.service';
import { ConnectDeviceDto } from './dto/connect-device.dto';
import { StartTelemetrySessionDto, StopTelemetrySessionDto } from './dto/telemetry-session.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedRequest, requireAuthenticatedUserId } from '../../core/auth/authenticated-user.util';

@ApiTags('Motorcycle Bluetooth & Fleet Diagnostic Telematics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  @Get('devices')
  @ApiOperation({ summary: 'List devices registered for the authenticated rider' })
  async listDevices(@Req() req: AuthenticatedRequest) {
    return this.devicesService.listDevices(requireAuthenticatedUserId(req));
  }

  @Post('devices/connect')
  @ApiOperation({ summary: 'Register a device connection for the authenticated rider' })
  async connectDevice(@Req() req: AuthenticatedRequest, @Body() dto: ConnectDeviceDto) {
    return this.devicesService.connectDevice(requireAuthenticatedUserId(req), dto);
  }

  @Post('devices/disconnect')
  @ApiOperation({ summary: 'Disconnect an owned device link' })
  async disconnectDevice(@Req() req: AuthenticatedRequest, @Body('deviceId') deviceId: string) {
    return this.devicesService.disconnectDevice(requireAuthenticatedUserId(req), deviceId);
  }

  @Get('devices/:id/status')
  @ApiOperation({ summary: 'Fetch an owned device connection state, RSSI, and battery level' })
  async getStatus(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.getDeviceStatus(requireAuthenticatedUserId(req), id);
  }

  @Get('devices/:id/capabilities')
  @ApiOperation({ summary: 'Query capabilities for an owned device' })
  async getCapabilities(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.getDeviceCapabilities(requireAuthenticatedUserId(req), id);
  }

  @Get('devices/:id/telemetry')
  @ApiOperation({ summary: 'Get telemetry for an owned device' })
  async getTelemetry(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.getLatestTelemetry(requireAuthenticatedUserId(req), id);
  }

  @Get('devices/:id/diagnostics')
  @ApiOperation({ summary: 'Get diagnostics for an owned device' })
  async getDiagnostics(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.getDeviceDiagnostics(requireAuthenticatedUserId(req), id);
  }

  @Post('devices/:id/diagnostics/clear')
  @ApiOperation({ summary: 'Clear diagnostics only on the simulator until a real ECU adapter exists' })
  async clearDiagnostics(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.clearDtcCodes(requireAuthenticatedUserId(req), id);
  }

  @Post('telemetry/sessions')
  @ApiOperation({ summary: 'Start a new telemetry recording session for the authenticated rider' })
  async startSession(@Req() req: AuthenticatedRequest, @Body() dto: StartTelemetrySessionDto) {
    return this.devicesService.startSession(requireAuthenticatedUserId(req), dto);
  }

  @Get('telemetry/sessions')
  @ApiOperation({ summary: 'List telemetry sessions for the authenticated rider' })
  async listSessions(@Req() req: AuthenticatedRequest) {
    return this.devicesService.listSessions(requireAuthenticatedUserId(req));
  }

  @Get('telemetry/sessions/:id')
  @ApiOperation({ summary: 'Get an owned telemetry session' })
  async getSession(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.devicesService.getSession(requireAuthenticatedUserId(req), id);
  }

  @Post('telemetry/sessions/:id/stop')
  @ApiOperation({ summary: 'Stop an owned telemetry session' })
  async stopSession(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: StopTelemetrySessionDto,
  ) {
    return this.devicesService.stopSession(requireAuthenticatedUserId(req), id, dto);
  }
}
