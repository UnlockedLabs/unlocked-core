import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import useSWR from 'swr';
import { toast } from 'sonner';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import API from '@/api/api';
import {
    GroupScreen,
    PermissionGroup,
    PermissionScreen,
    ServerResponseMany,
    ServerResponseOne
} from '@/types';
import {
    Column,
    ConfirmDialog,
    DataTable,
    FormModal,
    PageHeader
} from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';

type Flag = 'can_add' | 'can_edit' | 'can_delete';
type Flags = Record<Flag, boolean>;

const FLAGS: { key: Flag; label: string }[] = [
    { key: 'can_add', label: 'Add' },
    { key: 'can_edit', label: 'Edit' },
    { key: 'can_delete', label: 'Delete' }
];

const NO_FLAGS: Flags = { can_add: false, can_edit: false, can_delete: false };

function flagsOf(row: GroupScreen): Flags {
    return {
        can_add: row.can_add,
        can_edit: row.can_edit,
        can_delete: row.can_delete
    };
}

// One group's permissions: what its members may do on each screen. The
// checkboxes are saved together with Save Permissions.
export default function PermissionGroupScreens() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [draft, setDraft] = useState<Record<string, Flags>>({});
    const [saving, setSaving] = useState(false);
    const [showAdd, setShowAdd] = useState(false);
    const [newScreen, setNewScreen] = useState('');
    const [newFlags, setNewFlags] = useState<Flags>(NO_FLAGS);
    const [removing, setRemoving] = useState<GroupScreen | null>(null);

    const { data: groupResp, error: groupError } = useSWR<
        ServerResponseOne<PermissionGroup>,
        Error
    >(`/api/permission-groups/${id}`);
    const {
        data: rowsResp,
        error: rowsError,
        isLoading,
        mutate
    } = useSWR<ServerResponseMany<GroupScreen>, Error>(
        `/api/permission-groups/${id}/screens`
    );
    const { data: screensResp } = useSWR<ServerResponseMany<PermissionScreen>>(
        '/api/permission-screens'
    );
    const rows = useMemo(() => rowsResp?.data ?? [], [rowsResp]);

    useEffect(() => {
        setDraft(
            Object.fromEntries(rows.map((r) => [r.screen_name, flagsOf(r)]))
        );
    }, [rows]);

    const dirty = rows.some((r) => {
        const d = draft[r.screen_name];
        return d && FLAGS.some(({ key }) => d[key] !== r[key]);
    });

    // Only screens the group doesn't have yet can be added.
    const unassigned = useMemo(() => {
        const have = new Set(rows.map((r) => r.screen_name));
        return (screensResp?.data ?? []).filter((s) => !have.has(s.name));
    }, [rows, screensResp]);

    if (groupError) {
        return (
            <div className="full-page-center">
                <div className="text-red-600">Error loading the group</div>
            </div>
        );
    }

    const toggle = (screen: string, flag: Flag) =>
        setDraft((d) => ({
            ...d,
            [screen]: { ...d[screen], [flag]: !d[screen][flag] }
        }));

    const handleUpdate = async () => {
        setSaving(true);
        try {
            const body = rows.map((r) => ({
                screen_name: r.screen_name,
                ...draft[r.screen_name]
            }));
            const resp = await API.patch<string, object>(
                `permission-groups/${id}/screens`,
                body
            );
            if (!resp.success) {
                toast.error(resp.message || 'Failed to update permissions');
                return;
            }
            toast.success('Permissions saved');
            await mutate();
        } finally {
            setSaving(false);
        }
    };

    const openAdd = () => {
        setNewScreen('');
        setNewFlags(NO_FLAGS);
        setShowAdd(true);
    };

    // Locked like a save until the grid reloads, so no checkbox change is
    // made that the reload would drop.
    const handleAdd = async () => {
        setSaving(true);
        try {
            const resp = await API.post<string, object>(
                `permission-groups/${id}/screens`,
                { screen_name: newScreen, ...newFlags }
            );
            if (!resp.success) {
                toast.error(resp.message || 'Failed to add the screen');
                return;
            }
            toast.success('Screen added to the group');
            setShowAdd(false);
            await mutate();
        } finally {
            setSaving(false);
        }
    };

    const handleRemove = async () => {
        if (!removing) return;
        const resp = await API.delete(
            `permission-groups/${id}/screens/${removing.screen_name}`
        );
        if (!resp.success) {
            toast.error(resp.message || 'Failed to remove the screen');
        } else {
            toast.success(`${removing.title} removed from the group`);
            await mutate();
        }
        setRemoving(null);
    };

    // Adding or removing a screen reloads the grid, which would drop unsaved
    // checkbox changes, so both wait until those are saved.
    const lockedTitle = dirty
        ? 'Save Permissions first to keep your changes'
        : undefined;

    const columns: Column<GroupScreen>[] = [
        {
            key: 'title',
            header: 'Screen Name',
            render: (row) => <span className="font-medium">{row.title}</span>
        },
        {
            key: 'description',
            header: 'Screen Description',
            render: (row) => row.description ?? '—'
        },
        ...FLAGS.map(({ key, label }) => ({
            key,
            header: label,
            headerClassName: 'w-20 text-center',
            className: 'text-center',
            render: (row: GroupScreen) => (
                <Checkbox
                    aria-label={`${label} on ${row.title}`}
                    checked={draft[row.screen_name]?.[key] ?? false}
                    disabled={saving}
                    onCheckedChange={() => toggle(row.screen_name, key)}
                />
            )
        })),
        {
            key: 'actions',
            header: 'Actions',
            headerClassName: 'text-right',
            className: 'text-right',
            render: (row) => (
                <div className="flex items-center justify-end gap-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0"
                        title={lockedTitle ?? 'Remove Screen'}
                        aria-label={`Remove ${row.title}`}
                        disabled={dirty || saving}
                        onClick={() => setRemoving(row)}
                    >
                        <Trash2 className="size-4" />
                    </Button>
                </div>
            )
        }
    ];

    const updateButton = (
        <Button
            variant="brand"
            disabled={!dirty || saving}
            onClick={() => void handleUpdate()}
        >
            {saving ? 'Saving…' : 'Save Permissions'}
        </Button>
    );

    return (
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
            <PageHeader
                title={
                    groupResp
                        ? `${groupResp.data.name} Permissions`
                        : 'Group Permissions'
                }
                subtitle="Members can view every screen listed here. Tick what else they can do on each one."
                actions={
                    <Button
                        variant="outline"
                        onClick={() => void navigate('/permission-groups')}
                    >
                        <ArrowLeft className="size-4" />
                        Back to User Groups
                    </Button>
                }
            />

            <div className="flex items-center justify-between">
                <Button
                    variant="outline"
                    title={lockedTitle}
                    disabled={
                        dirty || saving || !rowsResp || unassigned.length === 0
                    }
                    onClick={openAdd}
                >
                    <Plus className="size-4" />
                    Add Screen to Group
                </Button>
                {updateButton}
            </div>

            {rowsError && !rowsResp ? (
                <div className="flex items-center gap-3 text-red-600">
                    Error loading this group's screens
                    <Button variant="outline" onClick={() => void mutate()}>
                        Retry
                    </Button>
                </div>
            ) : (
                <DataTable
                    columns={columns}
                    data={rows}
                    keyExtractor={(row) => row.screen_name}
                    isLoading={isLoading}
                    emptyMessage="This group has no screens yet."
                />
            )}

            <div className="flex justify-end">{updateButton}</div>

            <FormModal
                open={showAdd}
                onOpenChange={setShowAdd}
                title="Add Screen to Group"
                description={groupResp?.data.name}
                titleClassName="text-foreground"
            >
                <div className="space-y-4 py-4">
                    <div className="space-y-2">
                        <Label>Screen</Label>
                        <Select value={newScreen} onValueChange={setNewScreen}>
                            <SelectTrigger aria-label="Screen">
                                <SelectValue placeholder="Select a screen" />
                            </SelectTrigger>
                            <SelectContent>
                                {unassigned.map((s) => (
                                    <SelectItem key={s.name} value={s.name}>
                                        {s.title}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="flex gap-6">
                        {FLAGS.map(({ key, label }) => (
                            <div key={key} className="flex items-center gap-2">
                                <Checkbox
                                    id={`new-${key}`}
                                    checked={newFlags[key]}
                                    onCheckedChange={() =>
                                        setNewFlags((f) => ({
                                            ...f,
                                            [key]: !f[key]
                                        }))
                                    }
                                />
                                <Label htmlFor={`new-${key}`}>{label}</Label>
                            </div>
                        ))}
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => setShowAdd(false)}>
                        Cancel
                    </Button>
                    <Button
                        variant="brand"
                        disabled={!newScreen || saving}
                        onClick={() => void handleAdd()}
                    >
                        Save
                    </Button>
                </DialogFooter>
            </FormModal>

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => !open && setRemoving(null)}
                title="Remove screen?"
                description={`This group will no longer give its members access to ${removing?.title ?? 'this screen'}.`}
                confirmLabel="Remove"
                variant="destructive"
                onConfirm={() => void handleRemove()}
            />
        </div>
    );
}
