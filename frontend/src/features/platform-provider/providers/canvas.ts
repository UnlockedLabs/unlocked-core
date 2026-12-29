import PlatformProviderResidentRestrictions from '@/components/PlatformProviderResidentRestrictions';
import { canvasTokenHelp } from './CanvasTokenHelp';
import CanvasSetupSection from './CanvasSetupSection';
import type { PlatformProviderProfile } from './types';
export const canvasProfile: PlatformProviderProfile = {
    accountLabel: 'Canvas account ID',
    addressPlaceholder: 'https://yourschool.instructure.com',
    addressHelp: "Your Canvas site's address.",
    tokenHelp: canvasTokenHelp,
    about: [
        "Canvas holds the courses. Residents sign in to Canvas through UnlockEd, so they don't need a Canvas password.",
        "Saving the resident browser address sets up resident sign-in, both in UnlockEd and in Canvas's authentication settings.",
        "Facilities approve Canvas courses on Resident Enrollment. A resident's Canvas account is created the first time they are enrolled."
    ],
    SetupSection: CanvasSetupSection,
    browserAddressHelp:
        'The Canvas address residents open in their browser. It may differ from the address UnlockEd uses to reach Canvas.',
    ResidentFeatures: PlatformProviderResidentRestrictions,
    visibleChecks: [
        'platform',
        'enabled',
        'connector',
        'sso_registration',
        'browser_origin',
        'account',
        'courses',
        'permissions',
        'sign_in_provider',
        'certificate_expiry',
        'invite_tools',
        'invite_features',
        'resident_sso'
    ],
    passedMessage:
        'Connection checks passed. Apply resident restrictions for each facility below, then test a resident sign-in.'
};
