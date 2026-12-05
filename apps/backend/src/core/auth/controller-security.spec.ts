import 'reflect-metadata';
import { ForbiddenException, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../modules/auth/jwt-auth.guard';
import { AnalyticsController } from '../../modules/analytics/analytics.controller';
import { CloudSyncController } from '../../modules/cloud-sync/cloud-sync.controller';
import { DevicesController } from '../../modules/devices/devices.controller';
import { DevicesService } from '../../modules/devices/devices.service';
import { DigitalTwinController } from '../../modules/digital_twin/digital_twin.controller';
import { DigitalTwinService } from '../../modules/digital_twin/digital_twin.service';
import { MaintenanceController } from '../../modules/maintenance/maintenance.controller';
import { MaintenanceService } from '../../modules/maintenance/maintenance.service';
import { PushNotificationsController } from '../../modules/push-notifications/push-notifications.controller';
import { RideHistoryController } from '../../modules/ride_history/ride_history.controller';
import { TripPlannerController } from '../../modules/trip_planner/trip_planner.controller';
import { VehicleRegistryController } from '../../modules/vehicle_registry/vehicle_registry.controller';
import { CloudSyncService } from '../../modules/cloud-sync/cloud-sync.service';
import { NotificationCategory } from '@rideos/notifications';

describe('Backend Controller JWT & Ownership Boundaries', () => {
  it('attaches JwtAuthGuard to all protected rider controllers and VehicleRegistryController.createUnverified', () => {
    const classGuardedControllers = [
      DigitalTwinController,
      PushNotificationsController,
      RideHistoryController,
      MaintenanceController,
      TripPlannerController,
      CloudSyncController,
      AnalyticsController,
      DevicesController,
    ];

    for (const ctrl of classGuardedControllers) {
      const guards = Reflect.getMetadata(GUARDS_METADATA, ctrl) || [];
      expect(guards).toContain(JwtAuthGuard);
    }

    const createUnverifiedGuards =
      Reflect.getMetadata(
        GUARDS_METADATA,
        VehicleRegistryController.prototype.createUnverified,
      ) || [];
    expect(createUnverifiedGuards).toContain(JwtAuthGuard);

    // Public vehicle catalog lookups remain unguarded
    const findAllGuards =
      Reflect.getMetadata(
        GUARDS_METADATA,
        VehicleRegistryController.prototype.getAllVehicles,
      ) || [];
    expect(findAllGuards).not.toContain(JwtAuthGuard);
  });

  it('rejects missing authenticated user identity without falling back to rider_default', async () => {
    const analyticsCtrl = new AnalyticsController({
      getRiderScore: jest.fn(),
      getFleetSummary: jest.fn(),
    } as any);
    const cloudSyncCtrl = new CloudSyncController(new CloudSyncService());
    const devicesCtrl = new DevicesController({
      connectDevice: jest.fn(),
      startSession: jest.fn(),
      listSessions: jest.fn(),
    } as any);

    await expect(analyticsCtrl.getFleetSummary({})).rejects.toThrow(UnauthorizedException);
    await expect(cloudSyncCtrl.getStatus({})).rejects.toThrow(UnauthorizedException);
    await expect(devicesCtrl.listSessions({})).rejects.toThrow(UnauthorizedException);
    await expect(devicesCtrl.listDevices({})).rejects.toThrow(UnauthorizedException);
    await expect(devicesCtrl.getStatus({}, 'dev_sim_01')).rejects.toThrow(UnauthorizedException);
  });

  it('blocks cross-rider access and global "all" listing on CloudSync, Analytics, RideHistory, and PushNotifications', async () => {
    const riderOneReq = { user: { userId: 'rider-1' } };
    const cloudSyncCtrl = new CloudSyncController(new CloudSyncService());
    const analyticsCtrl = new AnalyticsController({
      getRiderScore: jest.fn().mockResolvedValue({ riderId: 'rider-1' }),
      getFleetSummary: jest.fn().mockResolvedValue({ totalRides: 0 }),
    } as any);
    const rideHistoryCtrl = new RideHistoryController({
      getHistoryForRider: jest.fn().mockResolvedValue([]),
    } as any);
    const pushCtrl = new PushNotificationsController({
      registerDeviceToken: jest.fn().mockResolvedValue({ registered: true }),
      unregisterDeviceToken: jest.fn().mockResolvedValue(true),
      sendNotification: jest.fn(),
      sendEmergencySosAlert: jest.fn(),
      sendTheftAlert: jest.fn(),
    } as any);

    await expect(cloudSyncCtrl.listRides(riderOneReq, 'rider-2')).rejects.toThrow(ForbiddenException);
    await expect(cloudSyncCtrl.listRides(riderOneReq, 'all')).rejects.toThrow(ForbiddenException);
    await expect(
      cloudSyncCtrl.syncBatch(riderOneReq, {
        riderId: 'rider-2',
        telemetryBatch: [],
        pendingMaintenanceLogs: [],
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(analyticsCtrl.getScore(riderOneReq, 'rider-2')).rejects.toThrow(ForbiddenException);
    await expect(rideHistoryCtrl.getRiderHistory(riderOneReq, 'rider-2')).rejects.toThrow(ForbiddenException);
    await expect(
      pushCtrl.registerToken(riderOneReq, 'rider-2', 'token-xyz', 'android'),
    ).rejects.toThrow(ForbiddenException);

    await expect(cloudSyncCtrl.listRides(riderOneReq, 'rider-1')).resolves.toEqual([]);
    await expect(analyticsCtrl.getScore(riderOneReq, 'rider-1')).resolves.toEqual({ riderId: 'rider-1' });
    await expect(
      pushCtrl.send(riderOneReq, 'rider-1', 'EMERGENCY_SOS' as NotificationCategory, 'Test', 'Body'),
    ).resolves.toBeUndefined();
  });

  it('isolates DigitalTwin and Maintenance resources per authenticated rider', async () => {
    const riderOne = { user: { userId: 'rider-one' } };
    const riderTwo = { user: { userId: 'rider-two' } };

    const twinCtrl = new DigitalTwinController(new DigitalTwinService());
    const createdTwin = await twinCtrl.reconstruct(riderOne, {
      vehicleId: 'v_shared_model',
      manufacturer: 'Yamaha',
      model: 'R1M',
      year: 2025,
    } as any);

    await expect(twinCtrl.getById(riderOne, createdTwin.twinId)).resolves.toBeDefined();
    await expect(twinCtrl.getById(riderTwo, createdTwin.twinId)).rejects.toThrow(ForbiddenException);
    await expect(twinCtrl.purgePhotos(riderTwo, createdTwin.twinId)).rejects.toThrow(ForbiddenException);
    await expect(twinCtrl.delete(riderTwo, createdTwin.twinId)).rejects.toThrow(ForbiddenException);
    await expect(twinCtrl.getById(riderTwo, 'vt_mt09sp_system')).resolves.toBeDefined();

    const maintCtrl = new MaintenanceController(new MaintenanceService());
    await maintCtrl.logService(riderOne, 'bike_r1m_private', 'OIL_CHANGE' as any, 5000);
    await expect(maintCtrl.getLogs(riderOne, 'bike_r1m_private')).resolves.toHaveLength(1);
    await expect(maintCtrl.getLogs(riderTwo, 'bike_r1m_private')).rejects.toThrow(ForbiddenException);
    await expect(
      maintCtrl.logService(riderTwo, 'bike_r1m_private', 'CHAIN_LUBE' as any, 5100),
    ).rejects.toThrow(ForbiddenException);
  });

  it('scopes device, telemetry, diagnostics and session actions to the authenticated rider', async () => {
    const riderOne = { user: { userId: 'rider-one' } };
    const riderTwo = { user: { userId: 'rider-two' } };
    const devicesCtrl = new DevicesController(new DevicesService());

    await devicesCtrl.connectDevice(riderOne, {
      deviceId: 'rider-one-obd',
      deviceName: 'Rider One OBD',
      protocolType: 'obd2_can',
    } as any);

    await expect(devicesCtrl.listDevices(riderTwo)).resolves.toEqual([
      expect.objectContaining({ id: 'dev_sim_01' }),
    ]);
    await expect(devicesCtrl.getStatus(riderTwo, 'rider-one-obd')).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.getCapabilities(riderTwo, 'rider-one-obd')).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.getTelemetry(riderTwo, 'rider-one-obd')).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.getDiagnostics(riderTwo, 'rider-one-obd')).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.disconnectDevice(riderTwo, 'rider-one-obd')).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.clearDiagnostics(riderTwo, 'rider-one-obd')).rejects.toThrow(NotFoundException);

    const session = await devicesCtrl.startSession(riderOne, { deviceId: 'rider-one-obd' } as any);
    await expect(devicesCtrl.getSession(riderTwo, session.sessionId)).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.stopSession(riderTwo, session.sessionId, {} as any)).rejects.toThrow(NotFoundException);
    await expect(devicesCtrl.getSession(riderOne, session.sessionId)).resolves.toMatchObject({
      userId: 'rider-one',
    });
    await expect(devicesCtrl.stopSession(riderOne, session.sessionId, {} as any)).resolves.toMatchObject({
      status: 'COMPLETED',
    });
  });
});
