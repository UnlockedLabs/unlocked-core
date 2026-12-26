import BrowserAddressSetup from './BrowserAddressSetup';
import SetupCard, { AboutPlatform } from './SetupCard';
import type { PlatformSetupProps } from './types';

export default function KolibriSetupSection(props: PlatformSetupProps) {
    const { profile } = props;
    return (
        <>
            <AboutPlatform name="Kolibri" about={profile.about} />
            <SetupCard
                title="Resident sign-in"
                description="Residents never need a Kolibri password. When they open a class from UnlockEd, UnlockEd signs them in to their own Kolibri account with a one-time password, and changes it again two minutes later."
            >
                <p className="text-sm text-muted-foreground">
                    Nothing to set up here. Save the address residents open
                    Kolibri at below; the connection test confirms this Kolibri
                    accepts UnlockEd&apos;s sign-in.
                </p>
            </SetupCard>
            <BrowserAddressSetup {...props} signInRegistered />
        </>
    );
}
