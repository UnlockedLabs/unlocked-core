export function canvasTokenHelp(baseUrl: string) {
    const site = baseUrl.replace(/\/$/, '');
    // The written directions always show: the API address may be one only
    // the server reaches. An https address is also offered as a link.
    const linkable = site.startsWith('https://');
    return (
        <div className="mt-2 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
                How to create a Canvas personal access token:
            </p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>
                    In Canvas, signed in as an admin, open{' '}
                    <strong>Account</strong>, then <strong>Settings</strong>.
                    {linkable && (
                        <>
                            {' '}
                            If this is the address you use in your browser, that
                            page is{' '}
                            <a
                                href={`${site}/profile/settings`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-primary underline"
                            >
                                {site}/profile/settings
                            </a>
                            .
                        </>
                    )}
                </li>
                <li>
                    Scroll to <strong>Approved Integrations</strong> and click{' '}
                    <strong>+ New Access Token</strong>.
                </li>
                <li>
                    Give it a purpose (e.g. &quot;UnlockEd&quot;), leave the
                    expiry blank, then click <strong>Generate Token</strong>.
                </li>
                <li>Copy the generated token and paste it above.</li>
            </ol>
        </div>
    );
}
