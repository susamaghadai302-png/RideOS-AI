import { ForbiddenException, Injectable } from '@nestjs/common';
import { MaintenanceLog, MaintenanceTaskType } from '@rideos/vehicle';

@Injectable()
export class MaintenanceService {
  private readonly bikeOwners = new Map<string, string>();
  private readonly logs: MaintenanceLog[] = [
    {
      id: 'maint-1',
      bikeId: 'bike-001',
      taskType: 'CHAIN_LUBE',
      performedAtKm: 12000,
      performedAtDate: new Date().toISOString(),
      nextDueKm: 12500,
      isCompleted: true,
      notes: 'Cleaned with degreaser and applied synthetic chain lube',
    },
    {
      id: 'maint-2',
      bikeId: 'bike-001',
      taskType: 'OIL_CHANGE',
      performedAtKm: 10000,
      performedAtDate: new Date().toISOString(),
      nextDueKm: 15000,
      isCompleted: true,
      notes: 'Replaced oil filter & 10W-40 full synthetic oil',
    },
  ];

  async getLogsForBike(bikeId: string, ownerId?: string): Promise<MaintenanceLog[]> {
    const existingOwner = this.bikeOwners.get(bikeId);
    if (ownerId && existingOwner && existingOwner !== ownerId) {
      throw new ForbiddenException('You are not authorized to access maintenance logs for this bike');
    }
    return this.logs.filter((log) => log.bikeId === bikeId);
  }

  async logTask(
    bikeId: string,
    taskType: MaintenanceTaskType,
    currentOdometerKm: number,
    intervalKm: number = 500,
    notes?: string,
    ownerId?: string,
  ): Promise<MaintenanceLog> {
    const existingOwner = this.bikeOwners.get(bikeId);
    if (ownerId) {
      if (existingOwner && existingOwner !== ownerId) {
        throw new ForbiddenException('You are not authorized to log maintenance for another rider bike');
      }
      if (!existingOwner) {
        this.bikeOwners.set(bikeId, ownerId);
      }
    }
    const newLog: MaintenanceLog = {
      id: `maint-${Date.now()}`,
      bikeId,
      taskType,
      performedAtKm: currentOdometerKm,
      performedAtDate: new Date().toISOString(),
      nextDueKm: currentOdometerKm + intervalKm,
      isCompleted: true,
      notes,
    };
    this.logs.push(newLog);
    return newLog;
  }
}
