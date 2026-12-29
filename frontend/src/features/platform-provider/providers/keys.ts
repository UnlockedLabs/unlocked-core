export const platformCheckKey = (providerId: number) =>
    `/api/platform-provider/providers/${providerId}/checks`;

export const signInKey = (providerId: number) =>
    `/api/platform-provider/providers/${providerId}/saml`;

// Core pages 20 at a time unless asked for more.
export function facilitiesKey(wanted: boolean) {
    return wanted ? '/api/facilities?per_page=1000' : null;
}

// A new address clears the saved sign-in settings.
export function staleAfterPlatformSave(
    providerId: number,
    clearedSignIn: boolean
) {
    return clearedSignIn
        ? [platformCheckKey(providerId), signInKey(providerId)]
        : [platformCheckKey(providerId)];
}

// A Central Office admin has no own institution and starts on none (0).
export function startingFacility(
    given: number | undefined,
    own: number | undefined
) {
    return given ?? own ?? 0;
}

// Linking removes the linked residents' course assignments.
export function residentsStaleAfter(change: 'link' | 'mark' | 'unmark') {
    return change === 'link';
}
