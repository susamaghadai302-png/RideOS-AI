import { ForbiddenException, Injectable } from '@nestjs/common';
import { MaintenanceLog, MaintenanceTaskType } from '@rideos/vehicle';

@Injectable()
export class MaintenanceService {
  private readonly bikeOwners = new Map<string, string>();
  // Never seed globally visible demo records. A record is only returned after
  // a rider has claimed/registered that bike through an authenticated write.
  private readonly logs: MaintenanceLog[] = [];

  async getLogsForBike(bikeId: string, ownerId: string): Promise<MaintenanceLog[]> {
    const existingOwner = this.bikeOwners.get(bikeId);
    if (!existingOwner) {
      return [];
    }
    if (existingOwner !== ownerId) {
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
    if (!ownerId || !ownerId.trim()) {
      throw new ForbiddenException('Authenticated rider ownership is required to record maintenance');
    }

    const existingOwner = this.bikeOwners.get(bikeId);
    if (existingOwner && existingOwner !== ownerId) {
      throw new ForbiddenException('You are not authorized to log maintenance for another rider bike');
    }
    if (!existingOwner) {
      this.bikeOwners.set(bikeId, ownerId);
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
