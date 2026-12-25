// The unmatched platform accounts in the course access review, and what the
// review says about them.

export interface AccountResident {
    id: number;
    name?: string;
    facility_id: number;
}

// A platform student account with no single resident link: none, or several
// (residents). One marked not_resident no longer blocks anything.
export interface UnmatchedAccount {
    id: string;
    name?: string;
    courses: string[];
    residents: AccountResident[];
    not_resident: boolean;
}

export interface LinkResident {
    id: number;
    name: string;
    username: string;
}

// linkOptions are the residents an account can be linked to here. A shared
// account is linked to one of its own residents at this facility; any other
// to one of the facility's residents with no account on the platform.
export function linkOptions(
    account: UnmatchedAccount,
    facility: number,
    linkResidents: LinkResident[]
) {
    return account.residents.length
        ? account.residents
              .filter((r) => r.facility_id === facility)
              .map((r) => ({ id: r.id, label: r.name ?? `Resident ${r.id}` }))
        : linkResidents.map((r) => ({
              id: r.id,
              label: `${r.name} (${r.username})`
          }));
}

// residentLabel names a shared account's resident. Residents at other
// facilities come unnamed unless the admin can see every facility.
export function residentLabel(r: AccountResident, facility: number) {
    return (
        r.name ??
        (r.facility_id === facility
            ? `Resident ${r.id}`
            : 'a resident at another facility')
    );
}

// sharedAccountAdvice says how a shared account is resolved, which is only
// here when one of its residents is at this facility.
export function sharedAccountAdvice(canLinkHere: boolean) {
    return canLinkHere
        ? 'Choose the one it belongs to.'
        : 'None of them are at this facility, so it’s linked from one of theirs.';
}

// unmatchedNotice says what unmatched accounts hold back. Where the platform
// links accounts itself (canLink false) they can only be marked here.
export function unmatchedNotice(enabled: boolean, canLink: boolean) {
    if (enabled)
        return 'Unmatched accounts hold back withdrawing their courses.';
    return canLink
        ? 'Link resident accounts before activating course restrictions.'
        : 'Mark the accounts that aren’t a resident’s, and have each resident sign in to the platform once, before activating course restrictions.';
}
