import type { ComponentType, ReactNode } from 'react';
import type { ProviderPlatform } from '@/types';
import type { CatalogWording } from '@/components/LMSConnectorCourses';

export interface PlatformSetupProps {
    provider: ProviderPlatform;
    profile: LMSProviderProfile;
    // Where the section renders its connection test, inside the shared
    // Setup verification section.
    diagnosticsTarget: HTMLElement | null;
    onChanged: () => void;
}

export interface LMSProviderProfile {
    accountLabel?: string;
    addressPlaceholder: string;
    addressHelp?: string;
    tokenHelp?: (baseUrl: string) => ReactNode;
    about: readonly string[];
    // Every section starts with About and Resident sign-in.
    SetupSection: ComponentType<PlatformSetupProps>;
    browserAddressHelp?: string;
    // Defaults to courses.
    catalogWording?: CatalogWording;
    ResidentFeatures?: ComponentType<{ allocationId: number }>;
    requiredChecks: readonly string[];
    visibleChecks: readonly string[];
    passedMessage: string;
}
