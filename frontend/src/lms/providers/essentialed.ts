import EssentialEdSetupSection from './EssentialEdSetupSection';
import { essentialEdTokenHelp } from './EssentialEdTokenHelp';
import type { LMSProviderProfile } from './types';
export const essentialEdProfile: LMSProviderProfile = {
    addressPlaceholder: 'https://api.essentialed.com/v20181129',
    addressHelp:
        "Essential Education's API address, including its version, as in the example.",
    tokenHelp: essentialEdTokenHelp,
    about: [
        "Essential Education's curriculum is the products each school licenses, such as GED Academy or Work Essentials.",
        "Every Essential Education account belongs to one school. Choose each facility's school below; facilities then approve its products on Resident Enrollment.",
        "Residents sign in through UnlockEd with SAML. A resident's Essential Education account is created, and the product added, the first time they open it from UnlockEd. Ending access switches their Essential Education account off; enrolling them again switches it back on."
    ],
    SetupSection: EssentialEdSetupSection,
    catalogWording: {
        heading: 'Products residents can use',
        help: "The products licensed to this facility's school. Approve the ones residents at this facility may be enrolled in. Approval does not enroll a resident.",
        retrieve: 'Reload products',
        column: 'Product',
        empty: "No assignable products are enabled for this facility's school. Contact Essential Education to enable products."
    },
    requiredChecks: ['enabled', 'sso_registration', 'schools', 'users'],
    visibleChecks: [
        'platform',
        'enabled',
        'connector',
        'sso_registration',
        'certificate_expiry',
        'schools',
        'courses',
        'users',
        'write_operations'
    ],
    passedMessage:
        "Connection checks passed. Choose each facility's school before enrolling residents."
};
