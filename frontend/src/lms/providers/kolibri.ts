import KolibriResidentFeatures from './KolibriResidentFeatures';
import KolibriSetupSection from './KolibriSetupSection';
import { kolibriLoginHelp } from './KolibriLoginHelp';
import type { LMSProviderProfile } from './types';
export const kolibriProfile: LMSProviderProfile = {
    accountLabel: 'Kolibri facility ID',
    addressPlaceholder: 'https://kolibri.example.org',
    addressHelp: "Kolibri's HTTPS address, from whoever hosts it.",
    tokenHelp: kolibriLoginHelp,
    about: [
        "Kolibri is a standalone learning platform its host runs and keeps up to date. UnlockEd connects to it with a Kolibri admin login and manages residents' accounts, classes and sign-in settings itself.",
        'Facilities approve Kolibri classes on Resident Enrollment. A resident\'s Kolibri account is created the first time they are enrolled, under the name "ue" and their UnlockEd user number, with their full name.'
    ],
    SetupSection: KolibriSetupSection,
    browserAddressHelp:
        'The Kolibri address residents open in their browser. It may differ from the address UnlockEd uses to reach Kolibri.',
    ResidentFeatures: KolibriResidentFeatures,
    requiredChecks: [
        'enabled',
        'browser_origin',
        'connection',
        'facility_admin',
        'device_permissions',
        'kolibri_version',
        'resident_sign_in'
    ],
    visibleChecks: [
        'platform',
        'enabled',
        'connector',
        'browser_origin',
        'connection',
        'facility_admin',
        'device_permissions',
        'sign_in_settings',
        'kolibri_version',
        'resident_sign_in'
    ],
    passedMessage:
        "Connection checks passed. Apply resident restrictions for each facility below to lock down Kolibri's sign-in settings, then test a resident sign-in."
};
