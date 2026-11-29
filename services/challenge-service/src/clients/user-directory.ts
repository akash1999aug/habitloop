import type { HttpClient } from './activity.client.js';

export interface UserName {
  id: string;
  displayName: string;
  timezone: string;
}

/** Resolves user display names through the User Service internal API (service token, no user JWT). */
export class UserDirectory {
  constructor(private readonly http: HttpClient) {}

  /** Users of the tenant among `ids` (ids that do not exist in the tenant are simply absent from the result). */
  async lookup(tenantId: string, ids: string[]): Promise<UserName[]> {
    if (ids.length === 0) return [];
    const users = await this.http.post<UserName[] | undefined>(`/internal/tenants/${tenantId}/users/lookup`, {
      internal: true,
      body: { ids },
    });
    return Array.isArray(users) ? users : [];
  }
}
