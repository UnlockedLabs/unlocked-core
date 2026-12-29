import PlatformProviderConnectionTest from '@/components/PlatformProviderConnectionTest';
import { AboutPlatform } from './SetupCard';
import { platformTypeLabel } from './labels';
import type { PlatformSetupProps } from './types';

export default function BasicSetupSection({
    provider,
    profile,
    diagnosticsTarget
}: PlatformSetupProps) {
    return (
        <>
            <AboutPlatform
                name={platformTypeLabel(provider.type)}
                about={profile.about}
            />
            <PlatformProviderConnectionTest
                diagnosticsTarget={diagnosticsTarget}
                providerId={provider.id}
                profile={profile}
            />
        </>
    );
}
