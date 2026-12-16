import BrowserAddressSetup from './BrowserAddressSetup';
import CanvasSignOn from './CanvasSignOn';
import { AboutPlatform } from './SetupCard';
import type { PlatformSetupProps } from './types';

export default function CanvasSetupSection(props: PlatformSetupProps) {
    const { provider, profile, onChanged } = props;
    const signInRegistered = !!provider.external_auth_provider_id;
    return (
        <>
            <AboutPlatform name="Canvas" about={profile.about} />
            <CanvasSignOn
                provider={provider}
                registered={signInRegistered}
                onChanged={onChanged}
            />
            <BrowserAddressSetup
                {...props}
                signInRegistered={signInRegistered}
            />
        </>
    );
}
