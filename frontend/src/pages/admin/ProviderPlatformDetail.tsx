import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import useSWR, { mutate as reload } from 'swr';
import {
    ProviderPlatform,
    ProviderPlatformState,
    ProviderPlatformType,
    ServerResponseOne
} from '@/types';
import { platformTypeLabel } from '@/features/platform-provider/providers/labels';
import { useAuth, hasFeature } from '@/auth/useAuth';
import { profileFor } from '@/features/platform-provider/providers';
import PlatformProviderAllocations from '@/components/PlatformProviderAllocations';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/platform-provider/requestTimeout';
import { FeatureAccess } from '@/types';
import API from '@/api/api';
import { PageHeader } from '@/components/shared/PageHeader';
import { FormModal } from '@/components/shared/FormModal';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import {
    EllipsisVerticalIcon,
    PencilSquareIcon,
    ArchiveBoxIcon,
    ChevronLeftIcon
} from '@heroicons/react/24/outline';
import { refreshPlatformCheck } from '@/features/platform-provider/providers/platformCheck';
import { canvasSignInKey } from '@/features/platform-provider/providers/canvasSignIn';

const providerStateStyles: Record<ProviderPlatformState, string> = {
    [ProviderPlatformState.ENABLED]:
        'bg-green-50 text-green-700 border-green-200',
    [ProviderPlatformState.DISABLED]:
        'bg-[#E2E7EA] text-foreground border-border',
    [ProviderPlatformState.ARCHIVED]: 'bg-red-50 text-red-700 border-red-200'
};

export default function ProviderPlatformDetail() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const { user } = useAuth();

    const [editProvider, setEditProvider] = useState<ProviderPlatform | null>(
        null
    );
    const [showEditModal, setShowEditModal] = useState(false);
    // The platform's setup section and the allocation section render their
    // check results here, in one Setup verification section below them.
    const [connectionChecksTarget, setConnectionChecksTarget] =
        useState<HTMLDivElement | null>(null);
    const [setupChecksTarget, setSetupChecksTarget] =
        useState<HTMLDivElement | null>(null);
    const [showArchiveConfirm, setShowArchiveConfirm] = useState(false);

    const {
        data: providerResp,
        mutate,
        isLoading,
        error
    } = useSWR<ServerResponseOne<ProviderPlatform>, Error>(
        id ? `/api/platform-provider/platforms/${id}` : null
    );
    const provider = providerResp?.data;

    if (!user || !hasFeature(user, FeatureAccess.ProviderAccess)) return null;

    const handleArchiveToggle = async () => {
        if (!provider) return;
        const newState =
            provider.state === ProviderPlatformState.ARCHIVED
                ? 'enabled'
                : 'archived';
        const resp = await API.patch<ProviderPlatform, { state: string }>(
            `platform-provider/platforms/${provider.id}`,
            { state: newState }
        );
        if (resp.success) {
            toast.success(
                newState === 'archived'
                    ? `"${provider.name}" is archived.`
                    : `"${provider.name}" is enabled.`
            );
            void mutate();
        } else {
            toast.error(resp.message || 'Unable to change the platform.');
        }
        setShowArchiveConfirm(false);
    };

    if (isLoading) {
        return (
            <div className="bg-[#E2E7EA] min-h-screen p-6">
                <div className="max-w-7xl mx-auto space-y-6">
                    <Skeleton className="h-10 w-64" />
                    <Skeleton className="h-48 w-full rounded-lg" />
                    <Skeleton className="h-48 w-full rounded-lg" />
                </div>
            </div>
        );
    }

    // A failed reload keeps the last platform loaded, so the setup forms
    // open below stay mounted; only a platform never loaded shows this.
    if (!provider) {
        return (
            <div className="bg-[#E2E7EA] min-h-screen p-6">
                <div className="max-w-7xl mx-auto">
                    <div className="bg-card rounded-lg border border-border p-8 text-center">
                        <p className="text-destructive">
                            This learning platform couldn&apos;t be loaded. It
                            may have been removed.
                        </p>
                        <Button
                            variant="outline"
                            className="mt-4"
                            onClick={() =>
                                void navigate('/learning-platforms/setup')
                            }
                        >
                            Back to Platform Setup
                        </Button>
                    </div>
                </div>
            </div>
        );
    }

    const isArchived = provider.state === ProviderPlatformState.ARCHIVED;
    // Everything specific to this platform type comes from its profile: its
    // setup section, resident features and connection checks.
    const lmsProfile = profileFor(provider.type);
    const SetupSection = lmsProfile.SetupSection;

    const infoFields = [
        { label: 'Type', value: platformTypeLabel(provider.type) },
        { label: 'Platform address', value: provider.base_url },
        ...(lmsProfile.accountLabel
            ? [{ label: lmsProfile.accountLabel, value: provider.account_id }]
            : [])
    ];

    return (
        <div className="bg-[#E2E7EA] min-h-screen p-6">
            <div className="max-w-7xl mx-auto space-y-6">
                <div>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                            void navigate('/learning-platforms/setup')
                        }
                    >
                        <ChevronLeftIcon className="size-4" />
                        Platform Setup
                    </Button>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="mb-4 flex items-center justify-between gap-3 rounded-md border border-destructive p-3 text-sm text-destructive"
                    >
                        <span>
                            This platform&apos;s latest details couldn&apos;t be
                            loaded. What&apos;s shown may be out of date.
                        </span>
                        {/* Retries without leaving the page, so unsaved
                            setup edits stay. */}
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void mutate()}
                        >
                            Retry
                        </Button>
                    </div>
                )}
                <PageHeader
                    title={provider.name}
                    actions={
                        <div className="flex items-center gap-2">
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button variant="outline">
                                        <EllipsisVerticalIcon className="size-5" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem
                                        onClick={() => {
                                            setEditProvider(provider);
                                            setShowEditModal(true);
                                        }}
                                    >
                                        <PencilSquareIcon className="size-4 mr-2" />
                                        Edit
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                        onClick={() =>
                                            setShowArchiveConfirm(true)
                                        }
                                    >
                                        <ArchiveBoxIcon className="size-4 mr-2" />
                                        {isArchived ? 'Enable' : 'Archive'}
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                    }
                />

                <div className="bg-card rounded-lg border border-border p-6">
                    <div className="flex items-center gap-2 mb-4">
                        <h2 className="text-sm font-semibold text-foreground">
                            Platform Details
                        </h2>
                        <span
                            className={`inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full border whitespace-nowrap ${providerStateStyles[provider.state]}`}
                        >
                            {provider.state}
                        </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {infoFields.map((f) => (
                            <div
                                key={f.label}
                                className="flex flex-col gap-1 rounded-md bg-[#E2E7EA] p-3"
                            >
                                <span className="text-xs font-medium text-muted-foreground">
                                    {f.label}
                                </span>
                                <span className="text-sm text-foreground break-all">
                                    {f.value}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>

                <SetupSection
                    key={provider.id}
                    provider={provider}
                    profile={lmsProfile}
                    diagnosticsTarget={connectionChecksTarget}
                    onChanged={() => void mutate()}
                />

                <PlatformProviderAllocations
                    diagnosticsTarget={setupChecksTarget}
                    key={`allocations-${provider.id}`}
                    providerId={provider.id}
                    providerName={provider.name}
                    ResidentFeatures={lmsProfile.ResidentFeatures}
                />

                <section aria-label="Setup verification" className="space-y-4">
                    <h2 className="text-lg font-semibold">
                        Setup verification
                    </h2>
                    <div ref={setConnectionChecksTarget} />
                    <div ref={setSetupChecksTarget} />
                </section>
            </div>

            <EditProviderModal
                open={showEditModal}
                onOpenChange={setShowEditModal}
                provider={editProvider}
                onSuccess={() => void mutate()}
            />

            <ConfirmDialog
                open={showArchiveConfirm}
                onOpenChange={setShowArchiveConfirm}
                title={isArchived ? 'Enable platform' : 'Archive platform'}
                description={
                    isArchived
                        ? `Enable "${provider.name}" again? Residents with access can open its courses again.`
                        : `Archive "${provider.name}"? Residents can't open its courses and nobody can be enrolled until it's enabled again. Enrollments, seats and learning records are kept.`
                }
                confirmLabel={isArchived ? 'Enable' : 'Archive'}
                onConfirm={() => void handleArchiveToggle()}
                variant={isArchived ? 'default' : 'destructive'}
            />
        </div>
    );
}

function EditProviderModal({
    open,
    onOpenChange,
    provider,
    onSuccess
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    provider: ProviderPlatform | null;
    onSuccess: () => void;
}) {
    const [name, setName] = useState('');
    const [baseUrl, setBaseUrl] = useState('');
    const [accessKey, setAccessKey] = useState('');
    // Kolibri signs in with an admin login, not a token.
    const [kolibriUser, setKolibriUser] = useState('');
    const [kolibriPassword, setKolibriPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    // The service's warning when the new address clears resident sign-in.
    const [signInWarning, setSignInWarning] = useState('');
    const isKolibri = provider?.type === ProviderPlatformType.KOLIBRI;

    useEffect(() => {
        if (open && provider) {
            setName(provider.name);
            setBaseUrl(provider.base_url);
            setAccessKey('');
            setKolibriUser('');
            setKolibriPassword('');
        }
    }, [open, provider]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        void save(false);
    };

    const save = async (clearSignIn: boolean) => {
        if (!provider) return;
        // Kolibri: both blank keeps the saved login; both filled replaces it.
        let credential = accessKey;
        if (isKolibri) {
            const user = kolibriUser.trim();
            if (!!user !== !!kolibriPassword) {
                toast.error(
                    'Enter both the Kolibri admin username and password, or leave both blank to keep the current login.'
                );
                return;
            }
            credential = user
                ? JSON.stringify({ username: user, password: kolibriPassword })
                : '';
        }
        setSubmitting(true);
        const resp = await API.patch<ProviderPlatform, object>(
            `platform-provider/platforms/${provider.id}`,
            {
                name,
                base_url: baseUrl,
                access_key: credential,
                clear_sign_in: clearSignIn
            },
            CANVAS_REQUEST_TIMEOUT_MS
        );
        setSubmitting(false);
        if (!resp.success && resp.status === 409) {
            setSignInWarning(resp.message);
            return;
        }
        if (resp.success) {
            toast.success(
                clearSignIn
                    ? 'Learning platform updated. Resident sign-in was cleared.'
                    : 'Learning platform updated.'
            );
            refreshPlatformCheck(provider.id);
            // The service deleted the sign-in settings the cards show.
            if (clearSignIn) void reload(canvasSignInKey(provider.id));
            onOpenChange(false);
            onSuccess();
        } else {
            toast.error(
                resp.message || 'Unable to update the learning platform.'
            );
        }
    };

    return (
        <>
            <FormModal
                open={open}
                onOpenChange={onOpenChange}
                title="Edit Learning Platform"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label
                            htmlFor="edit-platform-name"
                            className="text-sm font-medium text-foreground"
                        >
                            Name
                        </label>
                        <input
                            id="edit-platform-name"
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                            className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                        />
                    </div>
                    <div>
                        <label
                            htmlFor="edit-platform-type"
                            className="text-sm font-medium text-foreground"
                        >
                            Platform type
                        </label>
                        <p className="text-xs text-muted-foreground mt-0.5">
                            The type can&apos;t be changed. To use another type
                            of platform, add it as a new platform.
                        </p>
                        <Select value={provider?.type ?? ''} disabled>
                            <SelectTrigger
                                id="edit-platform-type"
                                className="mt-1 w-full"
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {provider && (
                                    <SelectItem value={provider.type}>
                                        {platformTypeLabel(provider.type)}
                                    </SelectItem>
                                )}
                            </SelectContent>
                        </Select>
                    </div>
                    <div>
                        <label
                            htmlFor="edit-platform-address"
                            className="text-sm font-medium text-foreground"
                        >
                            Platform address
                        </label>
                        <input
                            id="edit-platform-address"
                            type="url"
                            value={baseUrl}
                            onChange={(e) => setBaseUrl(e.target.value)}
                            required
                            className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                        />
                    </div>
                    <div>
                        {isKolibri ? (
                            <>
                                <label
                                    htmlFor="edit-platform-kolibri-user"
                                    className="text-sm font-medium text-foreground"
                                >
                                    Kolibri admin username
                                </label>
                                <input
                                    id="edit-platform-kolibri-user"
                                    type="text"
                                    autoComplete="off"
                                    value={kolibriUser}
                                    onChange={(e) =>
                                        setKolibriUser(e.target.value)
                                    }
                                    placeholder="Leave blank to keep current"
                                    className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                                />
                                <label
                                    htmlFor="edit-platform-kolibri-password"
                                    className="mt-3 block text-sm font-medium text-foreground"
                                >
                                    Kolibri admin password
                                </label>
                                <input
                                    id="edit-platform-kolibri-password"
                                    type="password"
                                    autoComplete="new-password"
                                    value={kolibriPassword}
                                    onChange={(e) =>
                                        setKolibriPassword(e.target.value)
                                    }
                                    placeholder="Leave blank to keep current"
                                    className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                                />
                            </>
                        ) : (
                            <>
                                <label
                                    htmlFor="edit-platform-token"
                                    className="text-sm font-medium text-foreground"
                                >
                                    Access token
                                </label>
                                <input
                                    id="edit-platform-token"
                                    type="password"
                                    value={accessKey}
                                    onChange={(e) =>
                                        setAccessKey(e.target.value)
                                    }
                                    placeholder="Leave blank to keep current"
                                    className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                                />
                            </>
                        )}
                        {!isKolibri && /[\r\n]/.test(accessKey) && (
                            <p className="mt-1 text-xs text-yellow-600">
                                Warning: the token contains a newline character,
                                which will cause authentication to fail. Make
                                sure to copy only the token text.
                            </p>
                        )}
                        {provider &&
                            profileFor(provider.type).tokenHelp?.(baseUrl)}
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => onOpenChange(false)}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="brand"
                            disabled={submitting}
                        >
                            {submitting ? 'Saving...' : 'Save Changes'}
                        </Button>
                    </div>
                </form>
            </FormModal>
            <ConfirmDialog
                open={signInWarning !== ''}
                onOpenChange={(next) => {
                    if (!next) setSignInWarning('');
                }}
                title="Change platform address"
                description={signInWarning}
                confirmLabel="Change address"
                onConfirm={() => {
                    setSignInWarning('');
                    void save(true);
                }}
                variant="destructive"
            />
        </>
    );
}
