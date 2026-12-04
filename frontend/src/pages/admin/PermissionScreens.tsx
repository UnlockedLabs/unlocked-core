import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';
import { toast } from 'sonner';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Edit, Eye, Plus } from 'lucide-react';
import API from '@/api/api';
import { hasPermission, isSysAdmin, useAuth } from '@/auth/useAuth';
import {
    PermissionAction,
    PermissionScreen,
    ServerResponseMany
} from '@/types';
import {
    Column,
    ConfirmDialog,
    DataTable,
    FormModal,
    PageHeader
} from '@/components/shared';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage
} from '@/components/ui/form';
import {
    addPermissionScreenSchema,
    AddPermissionScreenInput,
    permissionScreenSchema,
    PermissionScreenInput
} from '@/lib/validation';

// The name a screen starts with: program_certificates -> Program Certificates.
const defaultTitle = (name: string) =>
    name
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');

// Every screen groups can be given, with the switch that starts checking
// admins' permissions on it. Admins add and rename screens as their own
// groups allow; only system admins turn the switch, since turning it off
// widens access.
export default function PermissionScreens() {
    const navigate = useNavigate();
    const { user } = useAuth();
    const can = (action: PermissionAction) =>
        !!user && hasPermission(user, { screen: 'security_screens', action });
    const canAdd = can('add');
    const canEdit = can('edit');
    const canSwitch = !!user && isSysAdmin(user);
    const canViewGroups =
        !!user &&
        hasPermission(user, { screen: 'security_groups', action: 'view' });
    const [editing, setEditing] = useState<PermissionScreen | null>(null);
    const [switching, setSwitching] = useState<PermissionScreen | null>(null);
    const [showAdd, setShowAdd] = useState(false);

    const { data, isLoading, error, mutate } = useSWR<
        ServerResponseMany<PermissionScreen>,
        Error
    >('/api/permission-screens');
    const screens = data?.data ?? [];
    // Screens the code has that haven't been added. No others can be.
    const { data: availableResp, mutate: mutateAvailable } = useSWR<
        ServerResponseMany<string>,
        Error
    >(canAdd ? '/api/permission-screens/available' : null);
    const available = availableResp?.data ?? [];
    const noneToAdd = availableResp !== undefined && available.length === 0;

    const form = useForm<PermissionScreenInput>({
        resolver: zodResolver(permissionScreenSchema),
        defaultValues: { title: '', description: '' }
    });

    const addForm = useForm<AddPermissionScreenInput>({
        resolver: zodResolver(addPermissionScreenSchema),
        defaultValues: { name: '', title: '', description: '' }
    });

    const openAdd = () => {
        addForm.reset();
        setShowAdd(true);
    };

    const handleAdd = async (input: AddPermissionScreenInput) => {
        const resp = await API.post<PermissionScreen, object>(
            'permission-screens',
            { ...input, description: input.description ?? null }
        );
        // Another admin may have just added it, so refresh either way.
        await Promise.all([mutate(), mutateAvailable()]);
        if (!resp.success) {
            toast.error(resp.message || 'Failed to add the screen');
            return;
        }
        toast.success(`${input.title} added`);
        setShowAdd(false);
    };

    const openEdit = (screen: PermissionScreen) => {
        setEditing(screen);
        form.reset({
            title: screen.title,
            description: screen.description ?? ''
        });
    };

    const save = async (
        screen: PermissionScreen,
        changes: Partial<PermissionScreen>
    ) => {
        const resp = await API.patch<PermissionScreen, object>(
            `permission-screens/${screen.name}`,
            // The switch is only sent when it's changed, so saving the name
            // can't undo another admin switching it.
            {
                title: screen.title,
                description: screen.description,
                ...changes
            }
        );
        if (!resp.success) {
            toast.error(resp.message || 'Failed to save the screen');
            return false;
        }
        await mutate();
        return true;
    };

    const handleEdit = async (input: PermissionScreenInput) => {
        if (!editing) return;
        const ok = await save(editing, {
            title: input.title,
            description: input.description ?? null
        });
        if (ok) {
            toast.success(`${input.title} saved`);
            setEditing(null);
        }
    };

    const handleSwitch = async () => {
        if (!switching) return;
        const enforced = !switching.enforced;
        if (await save(switching, { enforced })) {
            toast.success(
                `Permissions ${enforced ? 'on' : 'off'} for ${switching.title}`
            );
        }
        setSwitching(null);
    };

    const columns: Column<PermissionScreen>[] = [
        {
            key: 'title',
            header: 'Screen Name',
            render: (s) => <span className="font-medium">{s.title}</span>
        },
        {
            key: 'description',
            header: 'Description',
            render: (s) => s.description ?? '—'
        },
        {
            key: 'enforced',
            header: 'Permissions On',
            headerClassName: 'w-36 text-center',
            className: 'text-center',
            render: (screen) => (
                <span
                    title={
                        canSwitch
                            ? undefined
                            : 'Only system admins can turn permissions on or off'
                    }
                >
                    <Switch
                        aria-label={`Permissions on for ${screen.title}`}
                        checked={screen.enforced}
                        disabled={!canSwitch}
                        onCheckedChange={() => setSwitching(screen)}
                    />
                </span>
            )
        },
        {
            key: 'actions',
            header: 'Actions',
            headerClassName: 'text-right',
            className: 'text-right',
            render: (screen) => (
                <div className="flex items-center justify-end gap-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0"
                        title={canEdit ? 'Edit Screen' : 'View Screen'}
                        aria-label={`${canEdit ? 'Edit' : 'View'} ${screen.title}`}
                        onClick={() => openEdit(screen)}
                    >
                        {canEdit ? (
                            <Edit className="size-4" />
                        ) : (
                            <Eye className="size-4" />
                        )}
                    </Button>
                </div>
            )
        }
    ];

    return (
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
            <PageHeader
                title="Screens"
                subtitle="The parts of the app that groups control. While a screen is off, every admin keeps the access they have today, so turn it on once its groups are set up."
                actions={
                    <>
                        {canViewGroups && (
                            <Button
                                variant="outline"
                                onClick={() =>
                                    void navigate('/permission-groups')
                                }
                            >
                                <ArrowLeft className="size-4" />
                                Back to User Groups
                            </Button>
                        )}
                        {canAdd && (
                            <Button
                                variant="brand"
                                disabled={available.length === 0}
                                onClick={openAdd}
                            >
                                <Plus className="size-4" />
                                Add Screen
                            </Button>
                        )}
                    </>
                }
            />
            {noneToAdd && (
                <p className="text-sm text-gray-600">
                    Every available screen has been added. New ones show up in
                    Add Screen after developers build them.
                </p>
            )}

            {error ? (
                <div className="text-red-600">Error loading screens</div>
            ) : (
                <DataTable
                    columns={columns}
                    data={screens}
                    keyExtractor={(s) => s.name}
                    isLoading={isLoading}
                    emptyMessage="No screens found."
                />
            )}

            <FormModal
                open={showAdd}
                onOpenChange={setShowAdd}
                title="Add Screen"
                description="It starts with permissions off. Add it to groups before you turn them on."
                titleClassName="text-foreground"
                className="max-h-[90vh] overflow-y-auto"
            >
                <Form {...addForm}>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void addForm.handleSubmit(handleAdd)(e);
                        }}
                    >
                        <div className="space-y-4 py-4">
                            <FormField
                                control={addForm.control}
                                name="name"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Screen</FormLabel>
                                        <Select
                                            value={field.value}
                                            onValueChange={(name) => {
                                                field.onChange(name);
                                                addForm.setValue(
                                                    'title',
                                                    defaultTitle(name),
                                                    { shouldValidate: true }
                                                );
                                            }}
                                        >
                                            <FormControl>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Select a screen" />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                {available.map((name) => (
                                                    <SelectItem
                                                        key={name}
                                                        value={name}
                                                    >
                                                        {defaultTitle(name)}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={addForm.control}
                                name="title"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Screen Name</FormLabel>
                                        <FormControl>
                                            <Input {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={addForm.control}
                                name="description"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Description</FormLabel>
                                        <FormControl>
                                            <Textarea {...field} />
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
                                onClick={() => setShowAdd(false)}
                            >
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                variant="brand"
                                disabled={addForm.formState.isSubmitting}
                            >
                                Add Screen
                            </Button>
                        </DialogFooter>
                    </form>
                </Form>
            </FormModal>

            <FormModal
                open={editing !== null}
                onOpenChange={(open) => !open && setEditing(null)}
                title={canEdit ? 'Edit Screen' : 'Screen'}
                description={
                    canEdit
                        ? undefined
                        : 'You can view this screen but not change it'
                }
                titleClassName="text-foreground"
            >
                <Form {...form}>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void form.handleSubmit(handleEdit)(e);
                        }}
                    >
                        <div className="space-y-4 py-4">
                            <FormField
                                control={form.control}
                                name="title"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Screen Name</FormLabel>
                                        <FormControl>
                                            <Input
                                                {...field}
                                                disabled={!canEdit}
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
                                                disabled={!canEdit}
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
                                onClick={() => setEditing(null)}
                            >
                                {canEdit ? 'Cancel' : 'Close'}
                            </Button>
                            {canEdit && (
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
                open={switching !== null}
                onOpenChange={(open) => !open && setSwitching(null)}
                title={
                    switching?.enforced
                        ? 'Turn permissions off?'
                        : 'Turn permissions on?'
                }
                description={
                    switching?.enforced
                        ? `Every admin will get back the access they had to ${switching.title} before groups.`
                        : `Facility and department admins will only be able to do what their groups allow on ${switching?.title ?? 'this screen'}. Check their groups first.`
                }
                confirmLabel={switching?.enforced ? 'Turn Off' : 'Turn On'}
                onConfirm={() => void handleSwitch()}
            />
        </div>
    );
}
