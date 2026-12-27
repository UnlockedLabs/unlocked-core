// The addresses the Learning Platforms pages read, and which of them a
// change leaves out of date.

export const platformCheckKey = (providerId: number) =>
    `/api/platform-provider/providers/${providerId}/checks`;

// signInKey is a platform's saved resident sign-in settings, which both
// Canvas's and Essential Education's sign-in cards show.
export const signInKey = (providerId: number) =>
    `/api/platform-provider/providers/${providerId}/saml`;

// facilitiesKey asks for every institution on one page: core answers 20 a
// page unless asked for more.
export function facilitiesKey(wanted: boolean) {
    return wanted ? '/api/facilities?per_page=1000' : null;
}

// staleAfterPlatformSave is what a saved platform reloads: the platform
// provider tests the connection again, and a new address that cleared
// resident sign-in deleted the settings the sign-in cards show.
export function staleAfterPlatformSave(
    providerId: number,
    clearedSignIn: boolean
) {
    return clearedSignIn
        ? [platformCheckKey(providerId), signInKey(providerId)]
        : [platformCheckKey(providerId)];
}

// startingFacility is the facility a page opens on: the one it was given,
// else the admin's own institution. An admin at a Central Office location
// has none (own is undefined), and starts with none chosen (0).
export function startingFacility(
    given: number | undefined,
    own: number | undefined
) {
    return given ?? own ?? 0;
}

// residentsStaleAfter says whether an account change leaves the residents'
// course access out of date: linking removes the linked residents' course
// assignments. Marks change only the review, which is always read again.
export function residentsStaleAfter(change: 'link' | 'mark' | 'unmark') {
    return change === 'link';
}
