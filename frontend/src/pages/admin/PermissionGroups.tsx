import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';
import { toast } from 'sonner';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Edit, Eye, ListChecks, Plus, Trash2 } from 'lucide-react';
import API from '@/api/api';
import { hasPermission, useAuth } from '@/auth/useAuth';
import {
    PermissionAction,
    PermissionGroup,
    ScreenName,
    ServerResponseMany
} from '@/types';
import {
    Column,
    ConfirmDialog,
    DataTable,
    FormModal,
    PageHeader,
    SearchInput
} from '@/components/shared';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage
} from '@/components/ui/form';
import { permissionGroupSchema, PermissionGroupInput } from '@/lib/validation';
import AdminTabs from '@/pages/admin/AdminTabs';

// The group list: every group with its screens and members, where admins add,
// rename and delete groups and open a group's permissions, as their own groups
// allow. Without Edit a group opens read-only.
export default function PermissionGroups() {
    const navigate = useNavigate();
    const { user } = useAuth();
    const can = (screen: ScreenName, action: PermissionAction) =>
        !!user && hasPermission(user, { screen, action });
    const canAdd = can('security_groups', 'add');
    const canEdit = can('security_groups', 'edit');
    const canDelete = can('security_groups', 'delete');
    const canViewPermissions = can('security_group_permissions', 'view');
    const canEditPermissions = can('security_group_permissions', 'edit');
    const canViewScreens = can('security_screens', 'view');
    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [editing, setEditing] = useState<PermissionGroup | null>(null);
    const [showForm, setShowForm] = useState(false);
    const readOnly = editing !== null && !canEdit;
    const [deleting, setDeleting] = useState<PermissionGroup | null>(null);

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
        return () => clearTimeout(timer);
    }, [search]);

    const { data, isLoading, error, mutate } = useSWR<
        ServerResponseMany<PermissionGroup>,
        Error
    >(
        `/api/permission-groups${debouncedSearch ? `?search=${encodeURIComponent(debouncedSearch)}` : ''}`
    );
    const groups = data?.data ?? [];

    const form = useForm<PermissionGroupInput>({
        resolver: zodResolver(permissionGroupSchema),
        defaultValues: { name: '', description: '' }
    });

    const openForm = (group: PermissionGroup | null) => {
        setEditing(group);
        form.reset({
            name: group?.name ?? '',
            description: group?.description ?? ''
        });
        setShowForm(true);
    };

    const handleSave = async (input: PermissionGroupInput) => {
        const body = { name: input.name, description: input.description };
        const resp = editing
            ? await API.patch<PermissionGroup, object>(
                  `permission-groups/${editing.id}`,
                  body
              )
            : await API.post<PermissionGroup, object>(
                  'permission-groups',
                  body
              );
        if (!resp.success) {
            toast.error(resp.message || 'Failed to save the group');
            return;
        }
        toast.success(`Group ${input.name} saved`);
        setShowForm(false);
        await mutate();
    };

    const handleDelete = async () => {
        if (!deleting) return;
        const resp = await API.delete(`permission-groups/${deleting.id}`);
        if (!resp.success) {
            toast.error(resp.message || 'Failed to delete the group');
        } else {
            toast.success(`Group ${deleting.name} deleted`);
            await mutate();
        }
        setDeleting(null);
    };

    const columns: Column<PermissionGroup>[] = [
        {
            key: 'name',
            header: 'Group Name',
            render: (g) => <span className="font-medium">{g.name}</span>
        },
        {
            key: 'description',
            header: 'Description',
            render: (g) => g.description ?? '—'
        },
        { key: 'screens', header: 'Screens', render: (g) => g.screen_count },
        { key: 'members', header: 'Members', render: (g) => g.member_count },
        {
            key: 'actions',
            header: 'Actions',
            headerClassName: 'text-right',
            className: 'text-right',
            render: (group) => (
                <div className="flex items-center justify-end gap-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0"
                        title={canEdit ? 'Edit Group' : 'View Group'}
                        aria-label={`${canEdit ? 'Edit' : 'View'} ${group.name}`}
                        onClick={() => openForm(group)}
                    >
                        {canEdit ? (
                            <Edit className="size-4" />
                        ) : (
                            <Eye className="size-4" />
                        )}
                    </Button>
                    {canViewPermissions && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0"
                            title={
                                canEditPermissions
                                    ? 'Edit Permissions'
                                    : 'View Permissions'
                            }
                            aria-label={`${canEditPermissions ? 'Edit' : 'View'} permissions for ${group.name}`}
                            onClick={() =>
                                void navigate(`/permission-groups/${group.id}`)
                            }
                        >
                            <ListChecks className="size-4" />
                        </Button>
                    )}
                    {canDelete && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0"
                            title="Delete Group"
                            aria-label={`Delete ${group.name}`}
                            onClick={() => setDeleting(group)}
                        >
                            <Trash2 className="size-4" />
                        </Button>
                    )}
                </div>
            )
        }
    ];

    return (
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
            <AdminTabs />
            <PageHeader
                title="User Groups"
                subtitle="Groups decide what admins can view, add, edit and delete on each screen"
                actions={
                    <>
                        {canViewScreens && (
                            <Button
                                variant="outline"
                                onClick={() =>
                                    void navigate('/permission-screens')
                                }
                            >
                                Screens
                            </Button>
                        )}
                        {canAdd && (
                            <Button
                                variant="brand"
                                onClick={() => openForm(null)}
                            >
                                <Plus className="size-4" />
                                Add Group
                            </Button>
                        )}
                    </>
                }
            />

            <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search by group name..."
                className="max-w-sm"
            />

            {error ? (
                <div className="text-red-600">Error loading groups</div>
            ) : (
                <DataTable
                    columns={columns}
                    data={groups}
                    keyExtractor={(g) => g.id}
                    isLoading={isLoading}
                    emptyMessage="No groups found."
                />
            )}

            <FormModal
                open={showForm}
                onOpenChange={setShowForm}
                title={
                    readOnly ? 'Group' : editing ? 'Edit Group' : 'Add Group'
                }
                description={
                    readOnly
                        ? 'You can view this group but not change it'
                        : undefined
                }
                titleClassName="text-foreground"
            >
                <Form {...form}>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void form.handleSubmit(handleSave)(e);
                        }}
                    >
                        <div className="space-y-4 py-4">
                            <FormField
                                control={form.control}
                                name="name"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Group Name</FormLabel>
                                        <FormControl>
                                            <Input
                                                {...field}
                                                disabled={readOnly}
                                            />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="description"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Description</FormLabel>
                                        <FormControl>
                                            <Textarea
                                                {...field}
                                                disabled={readOnly}
                                            />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setShowForm(false)}
                            >
                                {readOnly ? 'Close' : 'Cancel'}
                            </Button>
                            {!readOnly && (
                                <Button
                                    type="submit"
                                    variant="brand"
                                    disabled={form.formState.isSubmitting}
                                >
                                    Save
                                </Button>
                            )}
                        </DialogFooter>
                    </form>
                </Form>
            </FormModal>

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => !open && setDeleting(null)}
                title="Delete group?"
                description={`Delete ${deleting?.name ?? 'this group'}? A group must have no screens and no members before it can be deleted.`}
                confirmLabel="Delete"
                variant="destructive"
                onConfirm={() => void handleDelete()}
            />
        </div>
    );
}
