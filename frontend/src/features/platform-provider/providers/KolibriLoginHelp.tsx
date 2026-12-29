export function kolibriLoginHelp() {
    return (
        <div className="mt-2 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
                How to get Kolibri&apos;s address and an admin login for
                UnlockEd:
            </p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>
                    Ask whoever hosts Kolibri for its HTTPS address. UnlockEd
                    works with Kolibri 0.19 (tested with 0.19.5).
                </li>
                <li>
                    In Kolibri, signed in as a super admin, open{' '}
                    <strong>Facility</strong> → <strong>Users</strong> →{' '}
                    <strong>New user</strong> and create an account for UnlockEd
                    with the user type <strong>Admin</strong>.
                </li>
                <li>
                    Open <strong>Device</strong> → <strong>Permissions</strong>,
                    choose that account, and make it a super admin or give it
                    the manage content permission, so UnlockEd can turn off
                    guest access.
                </li>
                <li>Enter that username and password above.</li>
            </ol>
            <p className="mt-2">
                After adding the platform, open its Setup page to enter the
                address residents open Kolibri at and run the connection test.
            </p>
        </div>
    );
}
