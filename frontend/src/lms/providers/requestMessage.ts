// requestMessage is what to tell staff about a failed request: the server's
// message, or, when no answer came back, such as after the time limit (status 0), that the work
// may have finished anyway.
export function requestMessage(
    r: { status?: number; message?: string },
    fallback: string
) {
    if (!r.status)
        return "UnlockEd didn't get an answer. The change may still have been saved: reload the page to check before trying again.";
    if (r.message) return r.message;
    return fallback;
}
