// requestMessage is what to tell staff about a failed request: the server's
// message, or, when no answer came back, such as after the time limit
// (status 0), that the work may have finished anyway.
export function requestMessage(
    r: { status?: number; message?: string },
    fallback: string
) {
    if (!r.status)
        return "UnlockEd didn't get an answer. The change may still have been saved: reload the page to check before trying again.";
    if (r.message) return r.message;
    return fallback;
}

// enrollFailureTitle titles a failed enroll. With no answer (status 0) the
// enrollment may have been made, so it doesn't say it wasn't.
export function enrollFailureTitle(
    status: number | undefined,
    who: string,
    what: string
) {
    return status
        ? `${who} was not enrolled in ${what}.`
        : `${who}'s enrollment in ${what} wasn't confirmed.`;
}
