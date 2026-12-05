import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DevicesService } from './devices.service';
import { DeviceProtocolType } from './dto/connect-device.dto';

describe('DevicesService', () => {
  let service: DevicesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [DevicesService],
    }).compile();

    service = module.get<DevicesService>(DevicesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should list a rider-specific simulator without exposing another rider device', async () => {
    const list = await service.listDevices('rider_1');
    expect(list.length).toBe(1);
    expect(list[0].id).toBe('dev_sim_01');
    expect(list[0].protocolType).toBe(DeviceProtocolType.SIMULATOR);

    await service.connectDevice('rider_2', {
      deviceId: 'dev_yamaha_02',
      deviceName: 'Rider 2 Yamaha',
      protocolType: DeviceProtocolType.YAMAHA_CCU,
    });
    expect((await service.listDevices('rider_1')).map((device) => device.id)).not.toContain('dev_yamaha_02');
  });

  it('should connect a device and return its protocol capabilities for its owner', async () => {
    const device = await service.connectDevice('rider_1', {
      deviceId: 'dev_yamaha_01',
      deviceName: 'Yamaha CCU Link',
      protocolType: DeviceProtocolType.YAMAHA_CCU,
      macAddress: 'AA:BB:CC:11:22:33',
    });

    expect(device.isConnected).toBe(true);
    expect(device.capabilities.canStreamSpeed).toBe(true);
    await expect(service.getDeviceStatus('rider_1', 'dev_yamaha_01')).resolves.toMatchObject({
      name: 'Yamaha CCU Link',
    });
  });

  it('rejects cross-rider device and telemetry-session access and mutation', async () => {
    await service.connectDevice('rider_1', {
      deviceId: 'dev_private_01',
      deviceName: 'Rider 1 Private Device',
      protocolType: DeviceProtocolType.OBD2_CAN,
    });
    await expect(service.getDeviceStatus('rider_2', 'dev_private_01')).rejects.toThrow(NotFoundException);
    await expect(service.disconnectDevice('rider_2', 'dev_private_01')).rejects.toThrow(NotFoundException);
    await expect(service.getDeviceDiagnostics('rider_2', 'dev_private_01')).rejects.toThrow(NotFoundException);
    await expect(service.clearDtcCodes('rider_2', 'dev_private_01')).rejects.toThrow(NotFoundException);

    const session = await service.startSession('rider_1', { deviceId: 'dev_private_01' });
    expect(await service.listSessions('rider_1')).toHaveLength(1);
    expect(await service.listSessions('rider_2')).toHaveLength(0);
    await expect(service.getSession('rider_2', session.sessionId)).rejects.toThrow(NotFoundException);
    await expect(service.stopSession('rider_2', session.sessionId, {} as any)).rejects.toThrow(NotFoundException);
    await expect(service.stopSession('rider_1', session.sessionId, {} as any)).resolves.toMatchObject({
      status: 'COMPLETED',
    });
  });

  it('labels simulator telemetry honestly and never fabricates live hardware data', async () => {
    const simulated = await service.getLatestTelemetry('rider_1', 'dev_sim_01');
    expect(simulated.dataSource).toBe('SIMULATED');
    expect(simulated.speedKmh).toBe(62.5);

    await service.connectDevice('rider_1', {
      deviceId: 'dev_obd_01',
      deviceName: 'Unverified OBD adapter',
      protocolType: DeviceProtocolType.OBD2_CAN,
    });
    const unavailable = await service.getLatestTelemetry('rider_1', 'dev_obd_01');
    expect(unavailable.dataSource).toBe('DATA_UNAVAILABLE');
    expect(unavailable.speedKmh).toBeNull();
    expect(unavailable.engineRpm).toBeNull();

    const diagnostics = await service.getDeviceDiagnostics('rider_1', 'dev_obd_01');
    expect(diagnostics.ecuStatus).toBe('DATA_UNAVAILABLE');
    expect(diagnostics.activeDtcCount).toBeNull();
    await expect(service.clearDtcCodes('rider_1', 'dev_obd_01')).rejects.toThrow(ServiceUnavailableException);
  });

  it('should manage telemetry recording session', async () => {
    const session = await service.startSession('rider_1', {
      deviceId: 'dev_sim_01',
    });

    expect(session.sessionId).toBeDefined();
    expect(session.status).toBe('RECORDING');

    const stopped = await service.stopSession('rider_1', session.sessionId, {
      totalDistanceKm: 12.4,
      totalSamplesRecorded: 250,
      averageSpeedKmh: 52.0,
    });

    expect(stopped.status).toBe('COMPLETED');
    expect(stopped.summary?.totalDistanceKm).toBe(12.4);
  });
});
