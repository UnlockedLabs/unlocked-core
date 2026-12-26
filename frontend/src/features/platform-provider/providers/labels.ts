import { ProviderPlatformType } from '@/types';

const platformTypeLabels: Record<ProviderPlatformType, string> = {
    [ProviderPlatformType.CANVAS_CLOUD]: 'Canvas',
    [ProviderPlatformType.CANVAS_OSS]: 'Canvas (self-hosted)',
    [ProviderPlatformType.KOLIBRI]: 'Kolibri',
    [ProviderPlatformType.BRIGHTSPACE]: 'Brightspace',
    [ProviderPlatformType.ESSENTIAL_ED]: 'Essential Education'
};

export function platformTypeLabel(type: ProviderPlatformType): string {
    return platformTypeLabels[type] ?? type;
}

export function checkStatusLabel(status: string): string {
    switch (status) {
        case 'pass':
            return 'Passed';
        case 'fail':
            return 'Needs correction';
        case 'manual':
            return 'Administrator verification';
        case 'warn':
            return 'Warning';
        default:
            return 'Not tested';
    }
}
