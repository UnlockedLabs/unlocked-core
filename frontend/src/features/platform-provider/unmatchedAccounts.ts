export interface AccountResident {
    id: number;
    name?: string;
    facility_id: number;
}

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

// A shared account links only to one of its own residents at this facility.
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

// Residents at other facilities come unnamed unless the admin sees them all.
export function residentLabel(r: AccountResident, facility: number) {
    return (
        r.name ??
        (r.facility_id === facility
            ? `Resident ${r.id}`
            : 'a resident at another facility')
    );
}

export function sharedAccountAdvice(canLinkHere: boolean) {
    return canLinkHere
        ? 'Choose the one it belongs to.'
        : 'None of them are at this facility, so it’s linked from one of theirs.';
}

export function unmatchedNotice(enabled: boolean, canLink: boolean) {
    if (enabled)
        return 'Unmatched accounts hold back withdrawing their courses.';
    return canLink
        ? 'Link resident accounts before activating course restrictions.'
        : 'Mark the accounts that aren’t a resident’s, and have each resident sign in to the platform once, before activating course restrictions.';
}
