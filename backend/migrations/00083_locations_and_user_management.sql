-- +goose Up
-- Every facility becomes a location with a type: I (an institution, the
-- default) or A (an admin location, such as a central office). Admins at an
-- A location see every facility, as department admins did, so department
-- admins move to a new Central Office location and become plain admins.
-- System admins, SuperAdmin and system_batch among them, move there too, so
-- every admin is at a location.
-- +goose StatementBegin
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.facilities
    ADD COLUMN location_type VARCHAR(1) NOT NULL DEFAULT 'I';
ALTER TABLE public.facilities
    ADD CONSTRAINT facilities_location_type_check CHECK (location_type IN ('I', 'A')) NOT VALID;
ALTER TABLE public.facilities VALIDATE CONSTRAINT facilities_location_type_check;

-- A database with no facility yet is a fresh one: core creates Central
-- Office itself on startup, with the first id.
INSERT INTO public.facilities (name, timezone, location_type, created_at, updated_at)
SELECT 'Central Office', timezone, 'A', now(), now()
FROM public.facilities
WHERE deleted_at IS NULL
ORDER BY id
LIMIT 1;

-- Central Office's own settings start as every feature that is on at any
-- institution, which is what its admins get.
INSERT INTO public.facility_feature_flags (facility_id, feature_flag_id, enabled, created_at, updated_at)
SELECT o.id, ff.id, bool_or(COALESCE(ffo.enabled, ff.default_enabled)), now(), now()
FROM public.facilities o
CROSS JOIN public.feature_flags ff
CROSS JOIN public.facilities i
LEFT JOIN public.facility_feature_flags ffo ON ffo.facility_id = i.id AND ffo.feature_flag_id = ff.id
WHERE o.location_type = 'A' AND i.location_type = 'I' AND i.deleted_at IS NULL
GROUP BY o.id, ff.id;

INSERT INTO public.user_account_history (user_id, action, facility_id, created_at)
SELECT u.id, 'facility_transfer', o.id, now()
FROM public.users u
JOIN public.facilities o ON o.location_type = 'A'
WHERE u.role IN ('department_admin', 'system_admin');

UPDATE public.users
SET role = CASE WHEN role = 'department_admin' THEN 'facility_admin' ELSE role END,
    facility_id = (SELECT id FROM public.facilities WHERE location_type = 'A'),
    updated_at = now()
WHERE role IN ('department_admin', 'system_admin')
  AND EXISTS (SELECT 1 FROM public.facilities WHERE location_type = 'A');
-- +goose StatementEnd

-- The user management screens, named as in unlocked-contracts' permissions
-- package. They are enforced from the start: Admins goes to the Program
-- Coordinators group, so admins who manage admins today still can, and
-- the other three are for system admins until a group is given them.
INSERT INTO public.permission_screens (name, title, description, enforced) VALUES
    ('security_users', 'Admins', 'Admin accounts, their locations, groups and passwords', true),
    ('security_groups', 'User Groups', 'Groups and who is in them', true),
    ('security_group_permissions', 'Group Permissions', 'What each group can do on each screen', true),
    ('security_screens', 'Screens', 'Switching each screen''s permissions on or off', true);

INSERT INTO public.permission_group_screens (group_id, screen_name, can_add, can_edit, can_delete)
SELECT g.id, 'security_users', true, true, true
FROM public.permission_groups g
WHERE g.name = 'Program Coordinators';

-- Program costs get their own screen, enforced from the start and given to
-- Program Coordinators, so the department admins who record costs today
-- still can. Programs also limits costs to Admin location and system admins.
INSERT INTO public.permission_screens (name, title, description, enforced) VALUES
    ('program_costs', 'Program Costs', 'What a facility, or the whole state, pays for each program', true);

INSERT INTO public.permission_group_screens (group_id, screen_name, can_add, can_edit, can_delete)
SELECT g.id, 'program_costs', true, true, true
FROM public.permission_groups g
WHERE g.name = 'Program Coordinators';

-- Program Insights gets its own screen. It was part of Reports, so it starts
-- on wherever Reports is, for every group that has Reports.
INSERT INTO public.permission_screens (name, title, description, enforced)
SELECT 'program_insights', 'Program Insights', 'Program Tracking Insights: engagement, completions and enrollment trends', enforced
FROM public.permission_screens
WHERE name = 'program_reports';

INSERT INTO public.permission_group_screens (group_id, screen_name)
SELECT group_id, 'program_insights'
FROM public.permission_group_screens
WHERE screen_name = 'program_reports';

-- The rest of the app's screens. They start off, so every admin keeps what
-- they can do today until a system admin switches a screen on.
INSERT INTO public.permission_screens (name, title, description) VALUES
    ('facilities', 'Facilities', 'Adding, editing and deleting facilities'),
    ('residents', 'Residents', 'Resident accounts: adding, editing, transfers, passwords and deactivating'),
    ('resident_profile', 'Resident Profile', 'A resident''s profile, notes and account history'),
    ('knowledge_center', 'Knowledge Center', 'Libraries, videos and helpful links: adding, showing, featuring and removing'),
    ('knowledge_center_insights', 'Knowledge Center Insights', 'Knowledge Center usage and engagement'),
    ('learning_platforms', 'Learning Platforms', 'Learning platforms, their sign-in clients and user accounts'),
    ('platform_insights', 'Platform Insights', 'Logins and engagement across every feature');

-- Every admin can change the admins at their own facility today, and
-- department admins can add them too. Program Coordinators keeps that, but
-- only admins whose facility has Program Tracking on joined it, so the rest
-- join it now. It stays on Down: no one can tell them apart from members
-- added since.
INSERT INTO public.permission_group_users (group_id, user_id)
SELECT g.id, u.id
FROM public.users u
JOIN public.permission_groups g ON g.name = 'Program Coordinators'
WHERE u.role = 'facility_admin'
  AND u.deleted_at IS NULL
ON CONFLICT (group_id, user_id) DO NOTHING;

-- Two ready-made groups with full access: one for admins at Central Office,
-- with every screen, and one for admins at an institution, with every screen
-- but the user management ones. A site that already has a group by either
-- name keeps it as it is. A screen added later isn't in them until it's given
-- to them.
WITH created AS (
    INSERT INTO public.permission_groups (name, description) VALUES
        ('Central Office Super Users', 'Full access to every screen, including user management'),
        ('Institution Super Users', 'Full access to every screen except Admins, User Groups, Group Permissions and Screens')
    ON CONFLICT ((LOWER(name))) DO NOTHING
    RETURNING id, name
)
INSERT INTO public.permission_group_screens (group_id, screen_name, can_add, can_edit, can_delete)
SELECT c.id, s.name, true, true, true
FROM created c
CROSS JOIN public.permission_screens s
WHERE c.name = 'Central Office Super Users' OR s.name NOT LIKE 'security\_%';

-- Learning Platforms is off by default from now on. A facility that follows
-- the default keeps it on: it gets its own setting first.
INSERT INTO public.facility_feature_flags (facility_id, feature_flag_id, enabled, created_at, updated_at)
SELECT f.id, ff.id, ff.default_enabled, now(), now()
FROM public.facilities f
JOIN public.feature_flags ff ON ff.name = 'provider_platforms'
WHERE f.deleted_at IS NULL
ON CONFLICT (facility_id, feature_flag_id) DO NOTHING;

UPDATE public.feature_flags SET default_enabled = FALSE, updated_at = now()
WHERE name = 'provider_platforms';

-- +goose Down
-- Learning Platforms is on by default again. The settings Up gave facilities
-- stay: no one can tell them apart from ones set since.
UPDATE public.feature_flags SET default_enabled = TRUE, updated_at = now()
WHERE name = 'provider_platforms';

-- Admins at an A location go back to being department admins. Where each one
-- was before isn't kept, so they all move to the first institution; a
-- department admin sees every facility either way.
-- +goose StatementBegin
SET LOCAL lock_timeout = '5s';

-- Groups an admin made have who made them, so a group of theirs by these
-- names stays.
DELETE FROM public.permission_group_users WHERE group_id IN (
    SELECT id FROM public.permission_groups
    WHERE name IN ('Central Office Super Users', 'Institution Super Users') AND create_user_id IS NULL);
DELETE FROM public.permission_group_screens WHERE group_id IN (
    SELECT id FROM public.permission_groups
    WHERE name IN ('Central Office Super Users', 'Institution Super Users') AND create_user_id IS NULL);
DELETE FROM public.permission_groups
WHERE name IN ('Central Office Super Users', 'Institution Super Users') AND create_user_id IS NULL;

DELETE FROM public.permission_group_screens WHERE screen_name LIKE 'security\_%' OR screen_name IN (
    'program_costs', 'program_insights', 'facilities', 'residents', 'resident_profile',
    'knowledge_center', 'knowledge_center_insights', 'learning_platforms', 'platform_insights');
DELETE FROM public.permission_screens WHERE name LIKE 'security\_%' OR name IN (
    'program_costs', 'program_insights', 'facilities', 'residents', 'resident_profile',
    'knowledge_center', 'knowledge_center_insights', 'learning_platforms', 'platform_insights');

UPDATE public.users
SET role = CASE WHEN role = 'facility_admin' THEN 'department_admin' ELSE role END,
    facility_id = (SELECT id FROM public.facilities WHERE location_type = 'I' AND deleted_at IS NULL ORDER BY id LIMIT 1),
    updated_at = now()
WHERE facility_id IN (SELECT id FROM public.facilities WHERE location_type = 'A');

DELETE FROM public.facilities WHERE location_type = 'A';

ALTER TABLE public.facilities DROP COLUMN location_type;
-- +goose StatementEnd
