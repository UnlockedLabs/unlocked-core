-- +goose Up
-- Admin-managed permissions. An admin's access to a screen is the union of what
-- their groups grant on it; having a screen in a group means view. A screen's
-- permissions are checked only once its enforced switch is on, so this
-- migration changes nothing for anyone.
CREATE TABLE public.permission_screens (
    name           VARCHAR(64) PRIMARY KEY,
    title          VARCHAR(255) NOT NULL,
    description    TEXT,
    enforced       BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    update_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL
);

CREATE TABLE public.permission_groups (
    id             SERIAL PRIMARY KEY,
    name           VARCHAR(255) NOT NULL,
    description    TEXT,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    create_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    update_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX idx_permission_groups_name_lower ON public.permission_groups (LOWER(name));

CREATE TABLE public.permission_group_screens (
    group_id       INTEGER NOT NULL REFERENCES public.permission_groups(id),
    screen_name    VARCHAR(64) NOT NULL REFERENCES public.permission_screens(name),
    can_add        BOOLEAN NOT NULL DEFAULT false,
    can_edit       BOOLEAN NOT NULL DEFAULT false,
    can_delete     BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    create_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    update_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    PRIMARY KEY (group_id, screen_name)
);

CREATE TABLE public.permission_group_users (
    group_id       INTEGER NOT NULL REFERENCES public.permission_groups(id),
    user_id        INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    create_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_permission_group_users_user_id ON public.permission_group_users (user_id);

-- Every change an admin makes to permissions, written with the change. Rows
-- are only ever added.
CREATE TABLE public.permission_change_log (
    id          SERIAL PRIMARY KEY,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    admin_id    INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    action      VARCHAR(64) NOT NULL,
    group_id    INTEGER,
    screen_name VARCHAR(64),
    user_id     INTEGER,
    old_value   JSONB,
    new_value   JSONB
);
CREATE INDEX idx_permission_change_log_created_at ON public.permission_change_log (created_at);

-- The Program Tracking screens, named as in unlocked-contracts' permissions
-- package.
INSERT INTO public.permission_screens (name, title, description) VALUES
    ('programs', 'Programs', 'Program list, details, status and history'),
    ('program_classes', 'Classes', 'Classes, rooms and instructors'),
    ('program_schedule', 'Schedule', 'Class sessions, cancellations and reschedules'),
    ('program_enrollments', 'Enrollments', 'Enrolling residents and their enrollment status'),
    ('program_attendance', 'Attendance', 'Taking and correcting attendance'),
    ('program_reports', 'Reports', 'Program reports and exports');

-- One group that gives department and facility admins what they can do today.
-- Its members are the existing ones whose facility has Program Tracking on:
-- the facility's own setting, or the statewide default when it has none.
INSERT INTO public.permission_groups (name, description) VALUES
    ('Program Coordinators', 'Full access to Program Tracking, as department and facility admins had before groups');

INSERT INTO public.permission_group_screens (group_id, screen_name, can_add, can_edit, can_delete)
SELECT g.id, s.name, true, true, true
FROM public.permission_groups g CROSS JOIN public.permission_screens s;

INSERT INTO public.permission_group_users (group_id, user_id)
SELECT g.id, u.id
FROM public.users u
JOIN public.permission_groups g ON g.name = 'Program Coordinators'
JOIN public.feature_flags f ON f.name = 'program_management'
LEFT JOIN public.facility_feature_flags ff
    ON ff.facility_id = u.facility_id AND ff.feature_flag_id = f.id
WHERE u.role IN ('department_admin', 'facility_admin')
  AND u.deleted_at IS NULL
  AND COALESCE(ff.enabled, f.default_enabled);

-- +goose Down
DROP TABLE public.permission_change_log;
DROP TABLE public.permission_group_users;
DROP TABLE public.permission_group_screens;
DROP TABLE public.permission_groups;
DROP TABLE public.permission_screens;
