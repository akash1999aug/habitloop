import type { UserRole } from '@habitloop/contracts';

declare global {
  namespace App {
    interface SessionUser {
      id: string;
      tenantId: string;
      tenantSlug: string;
      role: UserRole;
      email: string;
      name: string;
      timezone: string;
    }
    interface Locals {
      user: SessionUser | null;
      accessToken: string | null;
    }
    interface Error {
      message: string;
      requestId?: string;
    }
  }
}

export {};
