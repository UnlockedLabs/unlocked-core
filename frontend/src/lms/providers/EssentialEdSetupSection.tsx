import { useEffect, useState } from 'react';
import API from '@/api/api';
import { loadAllFacilities } from '@/lms/providers/facilities';
import { CANVAS_REQUEST_TIMEOUT_MS } from '@/pages/admin/ProviderPlatformManagement';
import { Button } from '@/components/ui/button';
import LMSConnectionTest from '@/components/LMSConnectionTest';
import { refreshPlatformCheck } from './platformCheck';
import { ProviderPlatformState } from '@/types';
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
    const [facilities, setFacilities] = useState<
        { id: number; name: string }[]
    >([]);
    const [found, setFound] = useState<OrgUnit[]>();
    const [mapped, setMapped] = useState<FacilityOrgUnit[]>([]);
    // The school ID can be edited once the saved schools have been read, so
    // a late read can't replace what the admin typed.
    const [mappingsRead, setMappingsRead] = useState(false);
    const [facility, setFacility] = useState(0);
    const [school, setSchool] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    // What the facilities or saved schools couldn't load, kept apart from a
    // facility's own messages so choosing a facility doesn't hide it.
    const [loadError, setLoadError] = useState('');

    const savedSchool = mapped.find(
        (m) => m.facility_id === facility
    )?.org_unit_id;

    async function loadMappings() {
        const response = await API.get<{
            facility_org_units: FacilityOrgUnit[];
        }>(`${root}/facility-org-units`);
        if (response.success && response.type === 'one') {
            setMapped(response.data.facility_org_units);
            setMappingsRead(true);
            return true;
        }
        return false;
    }

    async function loadAll() {
        setLoadError('');
        const [all, mappings] = await Promise.all([
            loadAllFacilities(),
            loadMappings()
        ]);
        if (all) setFacilities(all);
        if (!all || !mappings)
            setLoadError(
                !all
                    ? 'Unable to load facilities.'
                    : 'Unable to load facility schools.'
            );
    }

    useEffect(() => {
        void loadAll();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [provider.id]);

    useEffect(() => {
        setError('');
        setNotice('');
    }, [facility]);
    useEffect(() => {
        setSchool(savedSchool ?? '');
    }, [facility, savedSchool]);

    async function findSchools() {
        setBusy(true);
        setError('');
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
                setError(
                    response.message || "Unable to read the district's schools."
                );
        } finally {
            setBusy(false);
        }
    }

    async function saveSchool() {
        if (!facility) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const response = await API.put<object, { org_unit_id: string }>(
                `${root}/facility-org-units?facility_id=${facility}`,
                { org_unit_id: school.trim() },
                CANVAS_REQUEST_TIMEOUT_MS
            );
            if (response.success) {
                setNotice(
                    "School saved. Approve this facility's products on Resident Enrollment."
                );
                if (!(await loadMappings()))
                    setLoadError('Unable to load facility schools.');
                refreshPlatformCheck(provider.id);
            } else setError(response.message || 'Could not save the school.');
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
                    <select
                        className="rounded-md border border-border bg-background p-2"
                        value={facility}
                        disabled={busy || !enabled}
                        onChange={(e) => setFacility(Number(e.target.value))}
                    >
                        <option value={0}>Select a facility</option>
                        {facilities.map((f) => {
                            const s = mapped.find(
                                (m) => m.facility_id === f.id
                            )?.org_unit_id;
                            return (
                                <option key={f.id} value={f.id}>
                                    {f.name}
                                    {s
                                        ? ` — school ${s}`
                                        : mappingsRead
                                          ? ' — no school'
                                          : ''}
                                </option>
                            );
                        })}
                    </select>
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
                                    disabled={busy || !mappingsRead}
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
                                    !mappingsRead ||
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
                                                disabled={busy || !mappingsRead}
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
                                onClick={() => void loadAll()}
                            >
                                Retry
                            </Button>
                        </p>
                    )}
                    {error && (
                        <p className="text-sm text-destructive">{error}</p>
                    )}
                    {notice && <p className="text-sm">{notice}</p>}
                </div>
            </SetupCard>
            <LMSConnectionTest
                diagnosticsTarget={diagnosticsTarget}
                providerId={provider.id}
                profile={profile}
                ready
            />
        </>
    );
}
