import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import API from '@/api/api';
import { useFacilities } from '@/features/platform-provider/providers/facilities';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/features/platform-provider/requestTimeout';
import { Button } from '@/components/ui/button';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import PlatformProviderConnectionTest from '@/components/PlatformProviderConnectionTest';
import { refreshPlatformCheck } from './platformCheck';
import { requestMessage } from './requestMessage';
import { ProviderPlatformState } from '@/types';
import type { ServerResponseOne } from '@/types';
import type { PlatformSetupProps } from './types';
import EssentialEdSignOn from './EssentialEdSignOn';
import SetupCard, { AboutPlatform } from './SetupCard';

interface OrgUnit {
    id: string;
    label: string;
    students: number;
    staff: number;
    classes: number;
}
interface FacilityOrgUnit {
    facility_id: number;
    org_unit_id: string;
}

function describe(unit: OrgUnit) {
    const parts = [
        `${unit.students} student${unit.students === 1 ? '' : 's'}`,
        `${unit.staff} staff`,
        `${unit.classes} class${unit.classes === 1 ? '' : 'es'}`
    ];
    return `${unit.label || `School ${unit.id}`} (${parts.join(', ')})`;
}

// Every Essential Education resident account belongs to one school, so a
// facility is mapped to a school before its products can be approved.
export default function EssentialEdSetupSection({
    provider,
    profile,
    diagnosticsTarget
}: PlatformSetupProps) {
    const enabled = provider.state === ProviderPlatformState.ENABLED;
    const root = `platform-provider/providers/${provider.id}`;
    const facilitiesRead = useFacilities();
    const { facilities } = facilitiesRead;
    const mappingsRead = useSWR<
        ServerResponseOne<{ facility_org_units: FacilityOrgUnit[] }>
    >(`/api/${root}/facility-org-units`);
    // The school ID can be edited once the saved schools have been read, so
    // a late read can't replace what the admin typed.
    const mappingsLoaded = !!mappingsRead.data;
    const mapped = mappingsRead.data?.data.facility_org_units ?? [];
    const [found, setFound] = useState<OrgUnit[]>();
    const [facility, setFacility] = useState(0);
    // The school ID typed for a facility; another facility shows its own.
    const [typed, setTyped] = useState<{ facility: number; school: string }>();
    const [busy, setBusy] = useState(false);

    const savedSchool = mapped.find(
        (m) => m.facility_id === facility
    )?.org_unit_id;
    const school =
        typed?.facility === facility ? typed.school : (savedSchool ?? '');
    const setSchool = (value: string) => setTyped({ facility, school: value });
    // What couldn't load is kept apart from a facility's own messages, so
    // choosing a facility doesn't hide it.
    const loadError = facilitiesRead.error
        ? 'Unable to load facilities.'
        : mappingsRead.error
          ? 'Unable to load facility schools.'
          : '';
    const reload = () => {
        facilitiesRead.reload();
        void mappingsRead.mutate();
    };

    async function findSchools() {
        setBusy(true);
        try {
            // POST, like the course list: discovery pages through the
            // district's users and classes and can outlast a GET's limit.
            const response = await API.post<{ org_units: OrgUnit[] }, object>(
                `${root}/org-units`,
                {},
                undefined,
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (response.success && response.type === 'one')
                setFound(response.data.org_units);
            else
                toast.error(
                    requestMessage(
                        response,
                        "Unable to read the district's schools."
                    )
                );
        } finally {
            setBusy(false);
        }
    }

    async function saveSchool() {
        if (!facility) return;
        setBusy(true);
        try {
            const response = await API.put<object, { org_unit_id: string }>(
                `${root}/facility-org-units?facility_id=${facility}`,
                { org_unit_id: school.trim() },
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (response.success) {
                toast.success(
                    "School saved. Approve this facility's products on Resident Enrollment."
                );
                setTyped(undefined);
                await mappingsRead.mutate();
                refreshPlatformCheck(provider.id);
            } else
                toast.error(
                    requestMessage(response, 'Could not save the school.')
                );
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <AboutPlatform name="Essential Education" about={profile.about} />
            <EssentialEdSignOn providerId={provider.id} />
            <SetupCard
                title="Facility schools"
                description="Every Essential Education account belongs to one school, and the school can't be changed after an account is created. Choose the school each facility's residents are placed in. Essential Education supplies school IDs; schools that already have users or classes can be found below."
            >
                {!enabled && (
                    <p className="text-sm">
                        Enable the platform to choose schools.
                    </p>
                )}
                <label className="flex flex-col gap-1 text-sm max-w-sm">
                    Facility
                    <Select
                        value={facility ? String(facility) : ''}
                        disabled={busy || !enabled}
                        onValueChange={(v) => setFacility(Number(v))}
                    >
                        <SelectTrigger aria-label="Facility">
                            <SelectValue placeholder="Select a facility" />
                        </SelectTrigger>
                        <SelectContent>
                            {facilities.map((f) => {
                                const s = mapped.find(
                                    (m) => m.facility_id === f.id
                                )?.org_unit_id;
                                return (
                                    <SelectItem key={f.id} value={String(f.id)}>
                                        {f.name}
                                        {s
                                            ? ` — school ${s}`
                                            : mappingsLoaded
                                              ? ' — no school'
                                              : ''}
                                    </SelectItem>
                                );
                            })}
                        </SelectContent>
                    </Select>
                </label>
                {facility > 0 && (
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-end gap-2">
                            <label className="flex flex-col gap-1 text-sm">
                                Essential Education school ID
                                <input
                                    className="rounded-md border border-border bg-background p-2 w-48"
                                    inputMode="numeric"
                                    list={`ee-schools-${provider.id}`}
                                    value={school}
                                    disabled={busy || !mappingsLoaded}
                                    onChange={(e) => setSchool(e.target.value)}
                                />
                            </label>
                            <datalist id={`ee-schools-${provider.id}`}>
                                {found?.map((u) => (
                                    <option key={u.id} value={u.id}>
                                        {describe(u)}
                                    </option>
                                ))}
                            </datalist>
                            <Button
                                variant="brand"
                                disabled={
                                    busy ||
                                    !mappingsLoaded ||
                                    !school.trim() ||
                                    school.trim() === savedSchool
                                }
                                onClick={() => void saveSchool()}
                            >
                                {busy ? 'Working…' : 'Save school'}
                            </Button>
                            <Button
                                variant="outline"
                                disabled={busy}
                                onClick={() => void findSchools()}
                            >
                                Find schools in the district
                            </Button>
                        </div>
                        {found && (
                            <ul className="text-sm list-disc pl-5">
                                {found.length ? (
                                    found.map((u) => (
                                        <li key={u.id}>
                                            <Button
                                                variant="link"
                                                className="h-auto p-0"
                                                disabled={
                                                    busy || !mappingsLoaded
                                                }
                                                onClick={() => setSchool(u.id)}
                                            >
                                                {u.id}
                                            </Button>{' '}
                                            — {describe(u)}
                                        </li>
                                    ))
                                ) : (
                                    <li>
                                        No schools have users or classes yet.
                                        Enter the school ID from Essential
                                        Education.
                                    </li>
                                )}
                            </ul>
                        )}
                    </div>
                )}
                <div role="status" aria-live="polite">
                    {loadError && (
                        <p className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                            {loadError}
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={reload}
                            >
                                Retry
                            </Button>
                        </p>
                    )}
                </div>
            </SetupCard>
            <PlatformProviderConnectionTest
                diagnosticsTarget={diagnosticsTarget}
                providerId={provider.id}
                profile={profile}
            />
        </>
    );
}
