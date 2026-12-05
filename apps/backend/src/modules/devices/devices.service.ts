import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ConnectDeviceDto, DeviceProtocolType } from './dto/connect-device.dto';
import { StartTelemetrySessionDto, StopTelemetrySessionDto } from './dto/telemetry-session.dto';

export interface DeviceRecord {
  id: string;
  name: string;
  macAddress: string;
  protocolType: DeviceProtocolType;
  isConnected: boolean;
  rssi: number;
  batteryLevelPct?: number;
  lastConnectedAt?: string;
  capabilities: {
    canStreamRpm: boolean;
    canStreamSpeed: boolean;
    canStreamCoolant: boolean;
    canReadDtc: boolean;
    canClearDtc: boolean;
  };
}

export interface TelemetrySessionRecord {
  sessionId: string;
  userId: string;
  deviceId: string;
  startTime: string;
  endTime?: string;
  status: 'RECORDING' | 'PAUSED' | 'COMPLETED';
  summary?: {
    totalSamplesRecorded: number;
    totalDistanceKm: number;
    averageSpeedKmh: number;
    maxSpeedKmh: number;
    packetLossPercentage: number;
  };
}

@Injectable()
export class DevicesService {
  // Device records are isolated per authenticated rider. A Cloud Run process may
  // serve multiple riders, so a process-global deviceId map is not an ownership boundary.
  private readonly devicesByRider = new Map<string, Map<string, DeviceRecord>>();
  private readonly sessions = new Map<string, TelemetrySessionRecord>();

  private getRiderDevices(riderId: string): Map<string, DeviceRecord> {
    let devices = this.devicesByRider.get(riderId);
    if (!devices) {
      devices = new Map<string, DeviceRecord>();
      this.devicesByRider.set(riderId, devices);
    }
    return devices;
  }

  private ensureSimulator(riderId: string): void {
    const devices = this.getRiderDevices(riderId);
    if (devices.has('dev_sim_01')) return;

    devices.set('dev_sim_01', {
      id: 'dev_sim_01',
      name: 'RideOS Telemetry Simulator',
      macAddress: 'AA:BB:CC:DD:EE:01',
      protocolType: DeviceProtocolType.SIMULATOR,
      isConnected: true,
      rssi: -45,
      batteryLevelPct: 100,
      lastConnectedAt: new Date().toISOString(),
      capabilities: {
        canStreamRpm: true,
        canStreamSpeed: true,
        canStreamCoolant: true,
        canReadDtc: true,
        canClearDtc: true,
      },
    });
  }

  async listDevices(riderId: string): Promise<DeviceRecord[]> {
    this.ensureSimulator(riderId);
    return Array.from(this.getRiderDevices(riderId).values());
  }

  async connectDevice(riderId: string, dto: ConnectDeviceDto): Promise<DeviceRecord> {
    const devices = this.getRiderDevices(riderId);
    const existing = devices.get(dto.deviceId);
    const protocol = dto.protocolType || DeviceProtocolType.BLE_GENERIC;

    const record: DeviceRecord = {
      id: dto.deviceId,
      name: dto.deviceName,
      macAddress: dto.macAddress || '00:00:00:00:00:00',
      protocolType: protocol,
      isConnected: true,
      rssi: -58,
      lastConnectedAt: new Date().toISOString(),
      capabilities: {
        canStreamRpm: protocol !== DeviceProtocolType.BLE_GENERIC,
        canStreamSpeed: true,
        canStreamCoolant: protocol === DeviceProtocolType.OBD2_CAN || protocol === DeviceProtocolType.YAMAHA_CCU,
        canReadDtc: protocol === DeviceProtocolType.OBD2_CAN || protocol === DeviceProtocolType.SIMULATOR,
        canClearDtc: protocol === DeviceProtocolType.OBD2_CAN || protocol === DeviceProtocolType.SIMULATOR,
      },
    };

    // Preserve the same rider's existing device identity while never sharing it
    // with another rider who happens to submit the same deviceId.
    if (existing?.lastConnectedAt && !dto.deviceName) {
      record.name = existing.name;
    }
    devices.set(dto.deviceId, record);
    return record;
  }

  async disconnectDevice(riderId: string, deviceId: string): Promise<{ success: boolean; message: string }> {
    const device = await this.getDeviceStatus(riderId, deviceId);
    device.isConnected = false;
    this.getRiderDevices(riderId).set(deviceId, device);
    return { success: true, message: `Device ${deviceId} disconnected safely` };
  }

  async getDeviceStatus(riderId: string, deviceId: string): Promise<DeviceRecord> {
    // Provision the rider's own simulator on first direct lookup as well as on list/session calls.
    if (deviceId === 'dev_sim_01') {
      this.ensureSimulator(riderId);
    }
    const device = this.getRiderDevices(riderId).get(deviceId);
    if (!device) {
      // Hide whether another rider owns this identifier.
      throw new NotFoundException('Device not found for authenticated rider');
    }
    return device;
  }

  async getDeviceCapabilities(riderId: string, deviceId: string) {
    const device = await this.getDeviceStatus(riderId, deviceId);
    return {
      deviceId: device.id,
      protocol: device.protocolType,
      capabilities: device.capabilities,
    };
  }

  async getLatestTelemetry(riderId: string, deviceId: string) {
    const device = await this.getDeviceStatus(riderId, deviceId);
    const isSimulator = device.protocolType === DeviceProtocolType.SIMULATOR;
    const hasSimulatedTelemetry = isSimulator && device.isConnected;

    // Never report synthetic constants as REAL_DEVICE telemetry. This backend
    // service has no live BLE/ECU stream adapter; only its simulator has sample data.
    return {
      deviceId: device.id,
      timestamp: new Date().toISOString(),
      dataSource: isSimulator ? 'SIMULATED' : 'DATA_UNAVAILABLE',
      speedKmh: hasSimulatedTelemetry ? 62.5 : null,
      engineRpm: hasSimulatedTelemetry ? 6100 : null,
      batteryVoltage: hasSimulatedTelemetry ? 13.8 : null,
      coolantTempC: hasSimulatedTelemetry ? 88.0 : null,
      throttlePct: hasSimulatedTelemetry ? 32.0 : null,
      fuelPct: hasSimulatedTelemetry ? 78.0 : null,
      gear: hasSimulatedTelemetry ? 4 : null,
      vibrationLevelG: hasSimulatedTelemetry ? 0.28 : null,
    };
  }

  async getDeviceDiagnostics(riderId: string, deviceId: string) {
    const device = await this.getDeviceStatus(riderId, deviceId);
    const isSimulator = device.protocolType === DeviceProtocolType.SIMULATOR;
    return {
      deviceId: device.id,
      ecuStatus: isSimulator ? (device.isConnected ? 'SIMULATED' : 'DISCONNECTED') : 'DATA_UNAVAILABLE',
      protocol: device.protocolType,
      dataSource: isSimulator ? 'SIMULATED' : 'DATA_UNAVAILABLE',
      activeDtcCount: isSimulator ? 0 : null,
      dtcCodes: isSimulator ? [] : null,
      timestamp: new Date().toISOString(),
    };
  }

  async clearDtcCodes(riderId: string, deviceId: string) {
    const device = await this.getDeviceStatus(riderId, deviceId);
    if (device.protocolType !== DeviceProtocolType.SIMULATOR) {
      throw new ServiceUnavailableException(
        'Live ECU diagnostic-write adapter is not available; no command was sent.',
      );
    }
    if (!device.capabilities.canClearDtc) {
      throw new BadRequestException(`Protocol ${device.protocolType} does not permit write DTC clear commands`);
    }
    return {
      success: true,
      dataSource: 'SIMULATED',
      message: `Simulated diagnostic codes cleared on ${device.name}`,
      clearedAt: new Date().toISOString(),
    };
  }

  // Telemetry Session Management
  async startSession(riderId: string, dto: StartTelemetrySessionDto): Promise<TelemetrySessionRecord> {
    if (dto.deviceId === 'dev_sim_01') {
      this.ensureSimulator(riderId);
    }
    const device = await this.getDeviceStatus(riderId, dto.deviceId);
    if (!device.isConnected) {
      throw new BadRequestException('The selected device is not connected for this rider');
    }

    const sessionId = `sess_${randomUUID()}`;
    const record: TelemetrySessionRecord = {
      sessionId,
      userId: riderId,
      deviceId: dto.deviceId,
      startTime: new Date().toISOString(),
      status: 'RECORDING',
    };
    this.sessions.set(sessionId, record);
    return record;
  }

  async listSessions(riderId: string): Promise<TelemetrySessionRecord[]> {
    return Array.from(this.sessions.values()).filter((session) => session.userId === riderId);
  }

  async getSession(riderId: string, sessionId: string): Promise<TelemetrySessionRecord> {
    const session = this.sessions.get(sessionId);
    if (!session || session.userId !== riderId) {
      throw new NotFoundException('Telemetry session not found for authenticated rider');
    }
    return session;
  }

  async stopSession(
    riderId: string,
    sessionId: string,
    dto: StopTelemetrySessionDto,
  ): Promise<TelemetrySessionRecord> {
    const session = await this.getSession(riderId, sessionId);
    if (session.status !== 'RECORDING' && session.status !== 'PAUSED') {
      throw new BadRequestException('Telemetry session is not active');
    }
    session.endTime = new Date().toISOString();
    session.status = 'COMPLETED';
    session.summary = {
      totalSamplesRecorded: dto.totalSamplesRecorded ?? 120,
      totalDistanceKm: dto.totalDistanceKm ?? 5.2,
      averageSpeedKmh: dto.averageSpeedKmh ?? 48.0,
      maxSpeedKmh: dto.maxSpeedKmh ?? 85.0,
      packetLossPercentage: dto.packetLossPercentage ?? 0.5,
    };
    this.sessions.set(sessionId, session);
    return session;
  }
}
