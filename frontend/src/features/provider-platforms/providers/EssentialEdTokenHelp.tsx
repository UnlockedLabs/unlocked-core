export function essentialEdTokenHelp() {
    return (
        <div className="mt-2 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
                How to get an Essential Education API token:
            </p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>
                    Ask your Essential Education account manager or support for
                    an API token for your district. Their district admin console
                    doesn&apos;t create one.
                </li>
                <li>
                    Use the API address they give you with it. Production is{' '}
                    <strong>https://api.essentialed.com/v20181129</strong>; a
                    test environment has its own address.
                </li>
                <li>Paste the token above.</li>
            </ol>
            <p className="mt-2">
                After adding the platform, open its Setup page to choose each
                facility&apos;s school and save resident sign-in: the entity ID
                and ACS URL Essential Education gives you, and the signing
                certificate file they send.
            </p>
        </div>
    );
}
