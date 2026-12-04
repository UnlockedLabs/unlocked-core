import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

interface UserGroupsFieldProps {
    groups: { id: number; name: string }[];
    selected: number[];
    onChange: (ids: number[]) => void;
    isLoading?: boolean;
    disabled?: boolean;
}

// The groups an admin belongs to, as a Group Name / Member checklist.
export default function UserGroupsField({
    groups,
    selected,
    onChange,
    isLoading,
    disabled
}: UserGroupsFieldProps) {
    const toggle = (id: number) =>
        onChange(
            selected.includes(id)
                ? selected.filter((g) => g !== id)
                : [...selected, id]
        );

    return (
        <div className="space-y-2">
            <Label>Groups</Label>
            <div className="relative max-h-[min(16rem,35vh)] scroll-pt-9 overflow-y-auto rounded-md border border-border">
                <div className="sticky top-0 z-10 flex gap-3 border-b border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
                    <span className="flex-1">Group Name</span>
                    <span className="w-14 shrink-0 text-center">Member</span>
                </div>
                {isLoading ? (
                    <p className="px-3 py-2 text-sm text-muted-foreground">
                        Loading groups…
                    </p>
                ) : groups.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-muted-foreground">
                        No groups yet
                    </p>
                ) : (
                    groups.map((group) => (
                        <div
                            key={group.id}
                            className="flex items-center gap-3 px-3 py-2 odd:bg-background even:bg-muted/40"
                        >
                            <Label
                                htmlFor={`group-${group.id}`}
                                className="block min-w-0 flex-1 leading-normal font-normal wrap-anywhere"
                            >
                                {group.name}
                            </Label>
                            <div className="flex w-14 shrink-0 justify-center">
                                <Checkbox
                                    id={`group-${group.id}`}
                                    checked={selected.includes(group.id)}
                                    onCheckedChange={() => toggle(group.id)}
                                    disabled={disabled}
                                />
                            </div>
                        </div>
                    ))
                )}
            </div>
            <p className="text-xs text-gray-500">
                What the groups allow applies to screens whose permissions are
                on.
            </p>
        </div>
    );
}
