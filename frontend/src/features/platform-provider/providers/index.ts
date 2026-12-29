import { ProviderPlatformType } from '@/types';
import BasicSetupSection from './BasicSetupSection';
import type { PlatformProviderProfile } from './types';
import { canvasProfile } from './canvas';
import { essentialEdProfile } from './essentialed';
import { kolibriProfile } from './kolibri';

// A platform type UnlockEd can't connect to yet, such as Brightspace. Its
// connection test can never pass.
const unavailable: PlatformProviderProfile = {
    addressPlaceholder: 'https://',
    about: [
        "UnlockEd can't connect to this type of platform yet. Its courses can't be approved and residents can't be enrolled in it."
    ],
    SetupSection: BasicSetupSection,
    visibleChecks: ['platform', 'enabled', 'connector'],
    passedMessage: 'Connection checks completed.'
};
const profiles: Partial<Record<ProviderPlatformType, PlatformProviderProfile>> =
    {
        [ProviderPlatformType.CANVAS_CLOUD]: canvasProfile,
        [ProviderPlatformType.CANVAS_OSS]: canvasProfile,
        [ProviderPlatformType.ESSENTIAL_ED]: essentialEdProfile,
        [ProviderPlatformType.KOLIBRI]: kolibriProfile
    };
export function profileFor(
    type: ProviderPlatformType
): PlatformProviderProfile {
    return profiles[type] ?? unavailable;
}
