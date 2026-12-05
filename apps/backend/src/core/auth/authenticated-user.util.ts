import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

export interface AuthenticatedRequest {
  user?: {
    userId?: string;
    sub?: string;
    id?: string;
    email?: string;
  };
}

/**
 * Extracts the verified rider ID from an authenticated JWT request.
 * Throws UnauthorizedException instead of silently falling back to a default rider.
 */
export function requireAuthenticatedUserId(req: AuthenticatedRequest): string {
  const userId = req?.user?.userId || req?.user?.sub || req?.user?.id;
  if (!userId || typeof userId !== 'string' || !userId.trim()) {
    throw new UnauthorizedException('Authenticated rider identity is required');
  }
  return userId;
}

/**
 * Ensures the caller owns targetRiderId (when supplied in a param, query, or body)
 * and returns the caller's authenticated rider ID.
 */
export function assertRiderOwnership(
  req: AuthenticatedRequest,
  targetRiderId?: string | null,
): string {
  const authenticatedUserId = requireAuthenticatedUserId(req);
  if (
    targetRiderId !== undefined &&
    targetRiderId !== null &&
    targetRiderId.trim().length > 0 &&
    targetRiderId !== authenticatedUserId
  ) {
    throw new ForbiddenException('You are not authorized to access another rider resource');
  }
  return authenticatedUserId;
}
