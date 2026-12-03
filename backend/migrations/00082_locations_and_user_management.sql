-- +goose Up
-- Every facility becomes a location with a type: I (an institution, the
-- default) or O (any other location, such as a central office). Admins at an
-- O location see every facility, as department admins did, so department
-- admins move to a new Central Office location and become plain admins.
-- +goose StatementBegin
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.facilities
    ADD COLUMN location_type VARCHAR(1) NOT NULL DEFAULT 'I';
ALTER TABLE public.facilities
    ADD CONSTRAINT facilities_location_type_check CHECK (location_type IN ('I', 'O')) NOT VALID;
ALTER TABLE public.facilities VALIDATE CONSTRAINT facilities_location_type_check;

-- A database with no facility yet is a fresh one: core creates its default
-- facility on startup, and it must get the first id.
INSERT INTO public.facilities (name, timezone, location_type, created_at, updated_at)
SELECT 'Central Office', timezone, 'O', now(), now()
FROM public.facilities
WHERE deleted_at IS NULL
ORDER BY id
LIMIT 1;

-- Central Office has every feature that is on at any institution, so moving
-- doesn't take away anything a department admin had.
INSERT INTO public.facility_feature_flags (facility_id, feature_flag_id, enabled, created_at, updated_at)
SELECT o.id, ff.id, bool_or(COALESCE(ffo.enabled, ff.default_enabled)), now(), now()
FROM public.facilities o
CROSS JOIN public.feature_flags ff
CROSS JOIN public.facilities i
LEFT JOIN public.facility_feature_flags ffo ON ffo.facility_id = i.id AND ffo.feature_flag_id = ff.id
WHERE o.location_type = 'O' AND i.location_type = 'I' AND i.deleted_at IS NULL
GROUP BY o.id, ff.id;

INSERT INTO public.user_account_history (user_id, action, facility_id, created_at)
SELECT u.id, 'facility_transfer', o.id, now()
FROM public.users u
JOIN public.facilities o ON o.location_type = 'O'
WHERE u.role = 'department_admin';

UPDATE public.users
SET role = 'facility_admin',
    facility_id = (SELECT id FROM public.facilities WHERE location_type = 'O'),
    updated_at = now()
WHERE role = 'department_admin';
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

-- Every admin manages admins today, but only those whose facility has Program
-- Tracking on joined Program Coordinators, so the rest join it now. It stays
-- on Down: no one can tell them apart from members added since.
INSERT INTO public.permission_group_users (group_id, user_id)
SELECT g.id, u.id
FROM public.users u
JOIN public.permission_groups g ON g.name = 'Program Coordinators'
WHERE u.role = 'facility_admin'
  AND u.deleted_at IS NULL
ON CONFLICT (group_id, user_id) DO NOTHING;

-- +goose Down
-- Admins at an O location go back to being department admins. Where each one
-- was before isn't kept, so they all move to the first institution; a
-- department admin sees every facility either way.
-- +goose StatementBegin
SET LOCAL lock_timeout = '5s';

DELETE FROM public.permission_group_screens WHERE screen_name LIKE 'security\_%';
DELETE FROM public.permission_screens WHERE name LIKE 'security\_%';

UPDATE public.users
SET role = CASE WHEN role = 'facility_admin' THEN 'department_admin' ELSE role END,
    facility_id = (SELECT id FROM public.facilities WHERE location_type = 'I' AND deleted_at IS NULL ORDER BY id LIMIT 1),
    updated_at = now()
WHERE facility_id IN (SELECT id FROM public.facilities WHERE location_type = 'O');

DELETE FROM public.facilities WHERE location_type = 'O';

ALTER TABLE public.facilities DROP COLUMN location_type;
-- +goose StatementEnd
