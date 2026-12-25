import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';
import { useUrlPagination } from '@/hooks/useUrlPagination';
import { Pagination } from '@/components/Pagination';
import {
    ProviderPlatform,
    ProviderPlatformState,
    ProviderPlatformType,
    ServerResponseMany
} from '@/types';
import { useAuth, hasFeature } from '@/auth/useAuth';
import { FeatureAccess } from '@/types';
import API from '@/api/api';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/provider-platforms/requestTimeout';
import { profileFor } from '@/features/provider-platforms/providers';
import { platformTypeLabel } from '@/features/provider-platforms/providers/labels';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { FormModal } from '@/components/shared/FormModal';
import { DataTable, Column } from '@/components/shared/DataTable';
import { Button } from '@/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { toast } from 'sonner';
import {
    PlusIcon,
    ServerStackIcon,
    GlobeAltIcon
} from '@heroicons/react/24/outline';

// The platform types an administrator adds.
const addableTypes = [
    ProviderPlatformType.CANVAS_CLOUD,
    ProviderPlatformType.ESSENTIAL_ED,
    ProviderPlatformType.KOLIBRI
];

const providerStateStyles: Record<ProviderPlatformState, string> = {
    [ProviderPlatformState.ENABLED]:
        'bg-green-50 text-green-700 border-green-200',
    [ProviderPlatformState.DISABLED]: 'bg-muted text-foreground border-border',
    [ProviderPlatformState.ARCHIVED]: 'bg-red-50 text-red-700 border-red-200'
};

export default function ProviderPlatformManagement() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [showAddModal, setShowAddModal] = useState(false);
    const { page, perPage, setPage, setPerPage } = useUrlPagination(1, 20);

    const {
        data: providers,
        mutate,
        error,
        isLoading
    } = useSWR<ServerResponseMany<ProviderPlatform>, Error>(
        `/api/platform-provider/platforms?page=${page}&per_page=${perPage}`
    );

    if (!user || !hasFeature(user, FeatureAccess.ProviderAccess)) return null;

    const providerData = providers?.data ?? [];
    const totalItems = providers?.meta?.total ?? 0;

    const columns: Column<ProviderPlatform>[] = [
        {
            key: 'name',
            header: 'Name',
            render: (p) => (
                <div className="flex items-center gap-3">
                    <div className="rounded-lg p-2 bg-muted">
                        <GlobeAltIcon className="size-4 text-foreground" />
                    </div>
                    <span className="font-medium text-foreground">
                        {p.name}
                    </span>
                </div>
            )
        },
        {
            key: 'type',
            header: 'Type',
            render: (p) => (
                <span className="text-sm text-muted-foreground">
                    {platformTypeLabel(p.type)}
                </span>
            )
        },
        {
            key: 'state',
            header: 'Status',
            render: (p) => (
                <span
                    className={`inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full border whitespace-nowrap ${providerStateStyles[p.state]}`}
                >
                    {p.state}
                </span>
            )
        },
        {
            key: 'base_url',
            header: 'Platform address',
            render: (p) => (
                <span className="text-sm text-muted-foreground">
                    {p.base_url}
                </span>
            )
        }
    ];

    return (
        <div className="bg-[#E2E7EA] min-h-screen p-6">
            <div className="max-w-7xl mx-auto space-y-6">
                <PageHeader
                    title="Platform Setup"
                    subtitle="Connect the learning platforms residents use."
                    actions={
                        <Button
                            variant="brand"
                            onClick={() => setShowAddModal(true)}
                        >
                            <PlusIcon className="size-4 mr-1" />
                            Add Learning Platform
                        </Button>
                    }
                />

                {error ? (
                    <div className="bg-card rounded-lg border border-border p-8 text-center">
                        <p className="text-destructive">
                            Unable to load learning platforms.
                        </p>
                    </div>
                ) : !isLoading && providerData.length === 0 ? (
                    <EmptyState
                        icon={
                            <ServerStackIcon className="size-6 text-foreground" />
                        }
                        title="No learning platforms"
                        description="Add the first learning platform residents will use."
                        action={
                            <Button
                                variant="brand"
                                onClick={() => setShowAddModal(true)}
                            >
                                <PlusIcon className="size-4 mr-1" />
                                Add Learning Platform
                            </Button>
                        }
                    />
                ) : (
                    <div>
                        <DataTable
                            columns={columns}
                            data={providerData}
                            keyExtractor={(p) => p.id}
                            isLoading={isLoading}
                            emptyMessage="No learning platforms found."
                            onRowClick={(p) =>
                                void navigate(
                                    `/learning-platforms/setup/${p.id}`
                                )
                            }
                        />
                        <Pagination
                            currentPage={page}
                            totalItems={totalItems}
                            itemsPerPage={perPage}
                            onPageChange={setPage}
                            onItemsPerPageChange={setPerPage}
                            itemLabel="platforms"
                        />
                    </div>
                )}
            </div>

            <AddProviderModal
                open={showAddModal}
                onOpenChange={setShowAddModal}
                onSuccess={() => {
                    setPage(1);
                    void mutate();
                }}
            />
        </div>
    );
}

function AddProviderModal({
    open,
    onOpenChange,
    onSuccess
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSuccess: () => void;
}) {
    const [name, setName] = useState('');
    // Blank until the administrator chooses a type; it can't be saved blank.
    const [type, setType] = useState<ProviderPlatformType | ''>('');
    const [baseUrl, setBaseUrl] = useState('');
    const [accessKey, setAccessKey] = useState('');
    // Kolibri's API has no tokens: UnlockEd signs in with an admin login.
    const [kolibriUser, setKolibriUser] = useState('');
    const [kolibriPassword, setKolibriPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    // The Canvas accounts the access token administers, or the Kolibri
    // facilities the admin login administers, once looked up.
    const [accounts, setAccounts] = useState<CanvasAccount[] | null>(null);
    const [accountId, setAccountId] = useState('');

    const isCanvas =
        type === ProviderPlatformType.CANVAS_CLOUD ||
        type === ProviderPlatformType.CANVAS_OSS;
    const isKolibri = type === ProviderPlatformType.KOLIBRI;
    // Platforms added with an account looked up and confirmed.
    const needsAccount = isCanvas || isKolibri;
    const accountNoun = isKolibri ? 'Kolibri facility' : 'Canvas account';
    const credential = isKolibri
        ? JSON.stringify({
              username: kolibriUser.trim(),
              password: kolibriPassword
          })
        : accessKey;
    const profile = profileFor(type || ProviderPlatformType.CANVAS_CLOUD);

    const lookupSeq = useRef(0);
    const resetForm = () => {
        setName('');
        setType('');
        setBaseUrl('');
        setAccessKey('');
        setKolibriUser('');
        setKolibriPassword('');
        setAccounts(null);
        setAccountId('');
        lookupSeq.current++;
    };

    // A different type, address or token may administer different accounts,
    // so a lookup still running for the old entries is discarded.
    const clearAccounts = () => {
        setAccounts(null);
        setAccountId('');
        lookupSeq.current++;
    };

    const create = async (account: string) => {
        const resp = await API.post<ProviderPlatform, object>(
            'platform-provider/platforms',
            {
                name,
                type,
                base_url: baseUrl,
                account_id: account,
                access_key: credential,
                state: 'enabled'
            },
            undefined,
            CANVAS_REQUEST_TIMEOUT_MS
        );
        if (resp.success) {
            toast.success('Learning platform added.');
            resetForm();
            onOpenChange(false);
            onSuccess();
        } else {
            toast.error(resp.message || 'Unable to add the learning platform.');
        }
    };

    // Canvas and Kolibri: look up the accounts (Kolibri facilities) the
    // credentials administer first, then the administrator confirms one
    // before the platform is saved, because it can't be changed afterwards.
    // Every failure shows a message; the form stays open so the entries can
    // be corrected.
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            if (!needsAccount) {
                await create('');
                return;
            }
            if (accounts === null) {
                const seq = ++lookupSeq.current;
                const resp = await API.post<CanvasAccount, object>(
                    'platform-provider/platforms/accounts',
                    { type, base_url: baseUrl, access_key: credential },
                    undefined,
                    CANVAS_REQUEST_TIMEOUT_MS
                );
                if (seq !== lookupSeq.current) return;
                if (!resp.success) {
                    toast.error(
                        resp.message || `Unable to look up the ${accountNoun}.`
                    );
                    return;
                }
                const found = Array.isArray(resp.data) ? resp.data : [];
                if (found.length === 0) {
                    toast.error(
                        isKolibri
                            ? 'Kolibri did not return any facilities.'
                            : 'Canvas did not return any accounts.'
                    );
                    return;
                }
                setAccounts(found);
                setAccountId(found.length === 1 ? found[0].id : '');
                return;
            }
            // The Add button waits for a choice; this is the same check.
            if (!accountId) return;
            await create(accountId);
        } finally {
            setSubmitting(false);
        }
    };

    const describeAccount = (a: CanvasAccount) =>
        isKolibri
            ? `${a.name || 'Facility'} (facility ${a.id})`
            : `${a.name || `Account ${a.id}`} (account ${a.id}, ${a.parent_id ? 'sub-account' : 'root account'})`;

    const shortNoun = isKolibri ? 'Facility' : 'Account';
    const submitLabel = submitting
        ? needsAccount && accounts === null
            ? `Looking up ${shortNoun.toLowerCase()}...`
            : 'Adding...'
        : needsAccount && accounts === null
          ? `Look Up ${shortNoun}`
          : needsAccount
            ? `Confirm ${shortNoun} and Add Platform`
            : 'Add Platform';

    return (
        <FormModal
            open={open}
            onOpenChange={(v) => {
                onOpenChange(v);
                if (!v) resetForm();
            }}
            title="Add Learning Platform"
            description="Connect a learning platform residents will use."
            preventOutsideClose
        >
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                <div>
                    <label
                        htmlFor="add-platform-name"
                        className="text-sm font-medium text-foreground"
                    >
                        Name
                    </label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                        Staff and residents see this name.
                    </p>
                    <input
                        id="add-platform-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                    />
                </div>
                <div>
                    <label
                        htmlFor="add-platform-type"
                        className="text-sm font-medium text-foreground"
                    >
                        Platform type
                    </label>
                    <Select
                        value={type}
                        onValueChange={(v) => {
                            setType(v as ProviderPlatformType);
                            clearAccounts();
                            // Another type's address and credentials never
                            // carry over; only the name is kept.
                            setBaseUrl('');
                            setAccessKey('');
                            setKolibriUser('');
                            setKolibriPassword('');
                        }}
                    >
                        <SelectTrigger
                            id="add-platform-type"
                            className="mt-1 w-full"
                        >
                            <SelectValue placeholder="Choose a platform type…" />
                        </SelectTrigger>
                        <SelectContent>
                            {addableTypes.map((t) => (
                                <SelectItem key={t} value={t}>
                                    {platformTypeLabel(t)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {type && (
                    <>
                        <div>
                            <label
                                htmlFor="add-platform-address"
                                className="text-sm font-medium text-foreground"
                            >
                                Platform address
                            </label>
                            <p className="text-xs text-muted-foreground mt-0.5">
                                {[
                                    profile.addressHelp,
                                    "It must be on this deployment's list of allowed platform addresses."
                                ]
                                    .filter(Boolean)
                                    .join(' ')}
                            </p>
                            <input
                                id="add-platform-address"
                                type="url"
                                value={baseUrl}
                                onChange={(e) => {
                                    setBaseUrl(e.target.value);
                                    clearAccounts();
                                }}
                                required
                                placeholder={profile.addressPlaceholder}
                                className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                            />
                        </div>
                        <div>
                            {isKolibri ? (
                                <>
                                    <label
                                        htmlFor="add-platform-kolibri-user"
                                        className="text-sm font-medium text-foreground"
                                    >
                                        Kolibri admin username
                                    </label>
                                    <input
                                        id="add-platform-kolibri-user"
                                        type="text"
                                        autoComplete="off"
                                        value={kolibriUser}
                                        onChange={(e) => {
                                            setKolibriUser(e.target.value);
                                            clearAccounts();
                                        }}
                                        required
                                        className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                                    />
                                    <label
                                        htmlFor="add-platform-kolibri-password"
                                        className="mt-3 block text-sm font-medium text-foreground"
                                    >
                                        Kolibri admin password
                                    </label>
                                    <input
                                        id="add-platform-kolibri-password"
                                        type="password"
                                        autoComplete="new-password"
                                        value={kolibriPassword}
                                        onChange={(e) => {
                                            setKolibriPassword(e.target.value);
                                            clearAccounts();
                                        }}
                                        required
                                        className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                                    />
                                </>
                            ) : (
                                <>
                                    <label
                                        htmlFor="add-platform-token"
                                        className="text-sm font-medium text-foreground"
                                    >
                                        Access token
                                    </label>
                                    <input
                                        id="add-platform-token"
                                        type="password"
                                        value={accessKey}
                                        onChange={(e) => {
                                            setAccessKey(e.target.value);
                                            clearAccounts();
                                        }}
                                        required
                                        className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm"
                                    />
                                </>
                            )}
                            {!isKolibri && /[\r\n]/.test(accessKey) && (
                                <p className="mt-1 text-xs text-yellow-600">
                                    Warning: the token contains a newline
                                    character, which will cause authentication
                                    to fail. Make sure to copy only the token
                                    text.
                                </p>
                            )}
                            {profile.tokenHelp?.(baseUrl)}
                        </div>
                    </>
                )}
                {accounts && (
                    <div>
                        <p className="text-sm font-medium text-foreground">
                            {accountNoun}
                        </p>
                        {accounts.length === 1 ? (
                            <p className="mt-1 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
                                {describeAccount(accounts[0])}
                            </p>
                        ) : (
                            <>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    {isKolibri
                                        ? 'This login administers more than one facility. Choose the one UnlockEd should use.'
                                        : 'This access token administers more than one account. Choose the one UnlockEd should use.'}
                                </p>
                                <Select
                                    value={accountId}
                                    onValueChange={setAccountId}
                                >
                                    <SelectTrigger
                                        aria-label={accountNoun}
                                        className="mt-1 w-full"
                                    >
                                        <SelectValue
                                            placeholder={
                                                isKolibri
                                                    ? 'Choose a facility'
                                                    : 'Choose an account'
                                            }
                                        />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {accounts.map((a) => (
                                            <SelectItem key={a.id} value={a.id}>
                                                {describeAccount(a)}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </>
                        )}
                        <p className="mt-2 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-xs text-yellow-800">
                            The {accountNoun} can&apos;t be changed after the
                            platform is added. Check that it&apos;s the one
                            UnlockEd should use before confirming.
                        </p>
                    </div>
                )}
                <div className="flex justify-end gap-2 pt-2">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                            resetForm();
                            onOpenChange(false);
                        }}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        variant="brand"
                        disabled={
                            submitting ||
                            !type ||
                            (accounts !== null && !accountId)
                        }
                    >
                        {submitLabel}
                    </Button>
                </div>
            </form>
        </FormModal>
    );
}

// CanvasAccount is a Canvas account the entered access token administers.
interface CanvasAccount {
    id: string;
    name: string;
    parent_id: string;
}
