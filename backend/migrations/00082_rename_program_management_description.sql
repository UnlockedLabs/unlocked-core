-- +goose Up
-- Program Management is now called Program Tracking in the product (EN-347).
-- The flag key stays program_management; only the text shown in Feature Control changes.
UPDATE public.feature_flags
   SET description = 'Enables program tracking, class scheduling, attendance tracking, and resident enrollment functionality'
 WHERE name = 'program_management';

-- +goose Down
UPDATE public.feature_flags
   SET description = 'Enables program management, class scheduling, attendance tracking, and resident enrollment functionality'
 WHERE name = 'program_management';
