// Status 0 means no answer came back, so the change may have been saved.
export function requestMessage(
    r: { status?: number; message?: string },
    fallback: string
) {
    if (!r.status)
        return "UnlockEd didn't get an answer. The change may still have been saved: reload the page to check before trying again.";
    if (r.message) return r.message;
    return fallback;
}

export function enrollFailureTitle(
    status: number | undefined,
    who: string,
    what: string
) {
    return status
        ? `${who} was not enrolled in ${what}.`
        : `${who}'s enrollment in ${what} wasn't confirmed.`;
}
