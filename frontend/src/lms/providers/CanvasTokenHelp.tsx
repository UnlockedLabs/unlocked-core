export function canvasTokenHelp(baseUrl: string) {
    return (
        <div className="mt-2 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
                How to create a Canvas personal access token:
            </p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>
                    Open{' '}
                    {baseUrl ? (
                        <a
                            href={`${baseUrl.replace(/\/$/, '')}/profile/settings`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary underline"
                        >
                            {baseUrl.replace(/\/$/, '')}
                            /profile/settings
                        </a>
                    ) : (
                        <span className="italic">
                            (enter the platform address above) /profile/settings
                        </span>
                    )}{' '}
                    while logged in as an admin.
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
