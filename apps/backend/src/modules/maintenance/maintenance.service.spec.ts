import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { MaintenanceService } from './maintenance.service';

describe('MaintenanceService', () => {
  let service: MaintenanceService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [MaintenanceService],
    }).compile();

    service = module.get<MaintenanceService>(MaintenanceService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('does not expose unowned demo data and scopes maintenance logs to their rider', async () => {
    expect(await service.getLogsForBike('bike-001', 'rider-1')).toEqual([]);

    const log = await service.logTask(
      'bike_yamaha_r1m',
      'OIL_CHANGE' as any,
      4500,
      5000,
      'Full synthetic Motul 300V oil and OEM filter replaced',
      'rider-1',
    );

    expect(log.bikeId).toBe('bike_yamaha_r1m');
    expect(log.performedAtKm).toBe(4500);

    const logs = await service.getLogsForBike('bike_yamaha_r1m', 'rider-1');
    expect(logs).toHaveLength(1);
    expect(logs[0].taskType).toBe('OIL_CHANGE');

    await expect(service.getLogsForBike('bike_yamaha_r1m', 'rider-2')).rejects.toThrow(ForbiddenException);
    await expect(
      service.logTask('bike_yamaha_r1m', 'CHAIN_LUBE' as any, 4700, 500, 'Attempted cross-rider write', 'rider-2'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects maintenance writes without an authenticated owner', async () => {
    await expect(
      service.logTask('bike_no_owner', 'OIL_CHANGE' as any, 1000),
    ).rejects.toThrow(ForbiddenException);
  });
});
