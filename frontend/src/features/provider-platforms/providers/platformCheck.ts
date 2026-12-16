import { mutate } from 'swr';

export const platformCheckKey = (providerId: number) =>
    `/api/platform-provider/providers/${providerId}/checks`;

// refreshPlatformCheck reloads a platform's saved connection test after a
// settings save, which asks the platform provider for a new one.
export function refreshPlatformCheck(providerId: number) {
    void mutate(platformCheckKey(providerId));
}
