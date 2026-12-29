import { mutate } from 'swr';

import { platformCheckKey } from './keys';

export { platformCheckKey };

// refreshPlatformCheck reloads a platform's saved connection test after a
// settings save, which asks the platform provider for a new one.
export function refreshPlatformCheck(providerId: number) {
    void mutate(platformCheckKey(providerId));
}
