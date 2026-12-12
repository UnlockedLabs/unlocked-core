import { useEffect, useRef, useState } from 'react';
import API from '@/api/api';
import { Button } from '@/components/ui/button';
import SetupCard from './SetupCard';
import { refreshPlatformCheck } from '@/lms/providers/platformCheck';

interface Metadata {
    entity_id: string;
    sso_url: string;
    metadata_xml: string;
    cert_expires: string;
}
interface ServiceProvider {
    configured: boolean;
    entity_id?: string;
    acs_url?: string;
    metadata_url?: string;
    signing_certificates?: number;
    certificate_source?: '' | 'metadata' | 'pasted';
    certificates?: { sha256: string; expires: string }[];
    metadata_read_at?: string | null;
}

// UnlockEd is the SAML identity provider. Essential Education publishes no
// metadata, so its entity ID, ACS URL and signing certificate (used to check
// its sign-in requests) are entered here by hand.
export default function EssentialEdSignOn({
    providerId
}: {
    providerId: number;
}) {
    const [metadata, setMetadata] = useState<Metadata>();
    const [metadataError, setMetadataError] = useState('');
    const [entityId, setEntityId] = useState('');
    const [acsUrl, setAcsUrl] = useState('');
    const [certificate, setCertificate] = useState('');
    const [certificateName, setCertificateName] = useState('');
    const fileInput = useRef<HTMLInputElement>(null);
    const [saved, setSaved] = useState<ServiceProvider>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const spPath = `platform-provider/providers/${providerId}/saml`;
    // The saved settings must load before the fields can be edited, so a
    // slow read can't replace what the admin typed, and a failed one isn't
    // shown as "Not registered".
    const [savedState, setSavedState] = useState<
        'loading' | 'failed' | 'loaded'
    >('loading');
    const [savedAttempt, setSavedAttempt] = useState(0);

    useEffect(() => {
        void API.get<Metadata>('platform-provider/saml/metadata').then(
            (response) => {
                if (response.success && response.type === 'one')
                    setMetadata(response.data);
                else
                    setMetadataError(
                        response.message ||
                            'Unable to load UnlockEd sign-in metadata.'
                    );
            }
        );
    }, [spPath]);
    useEffect(() => {
        let current = true;
        setSavedState('loading');
        void API.get<ServiceProvider>(spPath).then((response) => {
            if (!current) return;
            if (response.success && response.type === 'one') {
                setSaved(response.data);
                setEntityId(response.data.entity_id ?? '');
                setAcsUrl(response.data.acs_url ?? '');
                setSavedState('loaded');
            } else setSavedState('failed');
        });
        return () => {
            current = false;
        };
    }, [spPath, savedAttempt]);

    function download() {
        if (!metadata) return;
        const url = URL.createObjectURL(
            new Blob([metadata.metadata_xml], {
                type: 'application/samlmetadata+xml'
            })
        );
        const a = document.createElement('a');
        a.href = url;
        a.download = 'unlocked-saml-idp-metadata.xml';
        // Some browsers cancel a download from a detached link, or one whose
        // address is revoked straight away.
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function save() {
        setNotice('');
        if (!entityId.trim() || !acsUrl.trim() || !hasCertificate) {
            setError(
                !hasCertificate
                    ? "Choose Essential Education's certificate file first."
                    : 'Enter the entity ID and ACS URL first.'
            );
            return;
        }
        setBusy(true);
        setError('');
        try {
            const response = await API.put<
                ServiceProvider,
                {
                    entity_id: string;
                    acs_url: string;
                    metadata_url: string;
                    signing_certificate?: string;
                }
            >(spPath, {
                entity_id: entityId.trim(),
                acs_url: acsUrl.trim(),
                metadata_url: '',
                ...(certificate.trim()
                    ? { signing_certificate: certificate.trim() }
                    : {})
            });
            if (response.success && response.type === 'one') {
                setSaved(response.data);
                refreshPlatformCheck(providerId);
                setCertificate('');
                setCertificateName('');
                setNotice(
                    'Saved. Residents with approved, assigned products are now signed in to Essential Education when they launch them.'
                );
            } else
                setError(
                    response.message || 'Could not save sign-in settings.'
                );
        } finally {
            setBusy(false);
        }
    }

    async function readCertificateFile(file: File | undefined) {
        setError('');
        if (!file) return;
        if (file.size > 16384) {
            setError('That file is too large to be a certificate.');
            return;
        }
        const text = await file.text();
        if (!text.includes('-----BEGIN CERTIFICATE-----')) {
            setError(
                "That file isn't a certificate. Choose the .crt or .pem file Essential Education sent."
            );
            return;
        }
        setCertificate(text);
        setCertificateName(file.name);
    }

    const unchanged =
        saved?.configured &&
        saved.entity_id === entityId.trim() &&
        saved.acs_url === acsUrl.trim() &&
        saved.certificate_source === 'pasted' &&
        !certificate;
    // A certificate saved earlier is kept when saving without a new file.
    const hasCertificate =
        !!certificate || saved?.certificate_source === 'pasted';
    const current = saved?.certificates?.[0];

    return (
        <SetupCard
            title="Resident sign-in (SAML)"
            description="Residents sign in to Essential Education through UnlockEd, without a separate password. Send Essential Education UnlockEd's metadata, then enter the entity ID and ACS URL they return and choose the signing certificate file they send."
        >
            <p className="text-sm">
                Status:{' '}
                <strong>
                    {savedState === 'loading'
                        ? 'Loading…'
                        : savedState === 'failed'
                          ? 'Unknown'
                          : saved?.configured
                            ? 'Registered'
                            : 'Not registered'}
                </strong>
            </p>
            {savedState === 'failed' && (
                <p className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                    Unable to load the saved sign-in settings.
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSavedAttempt((n) => n + 1)}
                    >
                        Retry
                    </Button>
                </p>
            )}
            {saved?.configured && (
                <p className="text-sm text-muted-foreground">
                    {saved.certificate_source === 'metadata'
                        ? `Essential Education's signing certificate was read from its metadata${saved.metadata_read_at ? ` on ${new Date(saved.metadata_read_at).toLocaleString()}` : ''}. UnlockEd reads it again every few hours.`
                        : saved.certificate_source === 'pasted'
                          ? `Essential Education's signing certificate is saved${current ? ` (expires ${new Date(current.expires).toLocaleDateString()})` : ''}. If they send a new one, choose it below and save.`
                          : "Essential Education's signing certificate hasn't been saved. Choose the certificate file they sent, so residents can open products."}
                </p>
            )}

            <div className="space-y-2 text-sm">
                <h3 className="font-medium">1. UnlockEd&apos;s metadata</h3>
                {metadataError && (
                    <p className="text-destructive">{metadataError}</p>
                )}
                {metadata && (
                    <>
                        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
                            <dt className="text-muted-foreground">Entity ID</dt>
                            <dd className="break-all">{metadata.entity_id}</dd>
                            <dt className="text-muted-foreground">
                                Sign-in URL
                            </dt>
                            <dd className="break-all">{metadata.sso_url}</dd>
                            <dt className="text-muted-foreground">
                                Certificate expires
                            </dt>
                            <dd>
                                {new Date(
                                    metadata.cert_expires
                                ).toLocaleDateString()}
                            </dd>
                            <dt className="text-muted-foreground">
                                Residents identified by
                            </dt>
                            <dd>
                                NameID: email address (UnlockEd identity ID
                                @ee.unlockedlabs.org, never a mailbox)
                            </dd>
                            <dt className="text-muted-foreground">
                                Attributes sent
                            </dt>
                            <dd>
                                email, first_name, last_name, school_id,
                                products (the resident&apos;s approved products,
                                the one they opened first)
                            </dd>
                        </dl>
                        <Button variant="outline" onClick={download}>
                            Download metadata
                        </Button>
                    </>
                )}
            </div>

            <div className="space-y-2 text-sm">
                <h3 className="font-medium">
                    2. Essential Education&apos;s settings
                </h3>
                <label className="flex flex-col gap-1 max-w-xl">
                    Entity ID
                    <input
                        className="rounded-md border border-border bg-background p-2"
                        value={entityId}
                        disabled={busy || savedState !== 'loaded'}
                        onChange={(e) => {
                            setEntityId(e.target.value);
                            setError('');
                        }}
                    />
                </label>
                <label className="flex flex-col gap-1 max-w-xl">
                    Assertion consumer service (ACS) URL
                    <input
                        className="rounded-md border border-border bg-background p-2"
                        value={acsUrl}
                        disabled={busy || savedState !== 'loaded'}
                        placeholder="https://"
                        onChange={(e) => {
                            setAcsUrl(e.target.value);
                            setError('');
                        }}
                    />
                </label>
                <div className="flex flex-col gap-1 max-w-xl">
                    <span>Signing certificate</span>
                    <div className="flex items-center gap-3">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={busy || savedState !== 'loaded'}
                            onClick={() => fileInput.current?.click()}
                        >
                            Choose certificate file
                        </Button>
                        <span className="text-muted-foreground break-all">
                            {certificateName ||
                                (saved?.certificate_source === 'pasted'
                                    ? 'Saved certificate in use'
                                    : 'No file chosen')}
                        </span>
                    </div>
                    <input
                        ref={fileInput}
                        type="file"
                        accept=".crt,.pem,.cer"
                        className="hidden"
                        onChange={(e) => {
                            void readCertificateFile(e.target.files?.[0]);
                            e.target.value = '';
                        }}
                    />
                    <p className="text-muted-foreground">
                        The .crt or .pem file Essential Education sent.
                    </p>
                </div>
                {current && saved?.certificate_source === 'pasted' && (
                    <p className="text-muted-foreground break-all">
                        Saved certificate SHA-256: {current.sha256}
                    </p>
                )}
                <Button
                    variant="brand"
                    disabled={busy || !!unchanged || savedState !== 'loaded'}
                    onClick={() => void save()}
                >
                    {busy ? 'Working…' : 'Save sign-in settings'}
                </Button>
                {!saved?.configured && (
                    <p className="text-muted-foreground">
                        Residents can&apos;t open Essential Education products
                        until these are saved.
                    </p>
                )}
            </div>

            <div role="status" aria-live="polite">
                {error && <p className="text-sm text-destructive">{error}</p>}
                {notice && <p className="text-sm">{notice}</p>}
            </div>
        </SetupCard>
    );
}
