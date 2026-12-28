-- For tests and samples only. It moves real entries of the audit log into the past, because
-- the app itself cannot change their time and nobody wants to wait three weeks.
--   psql -v names=alice,bob -f move_activity.sql
-- Each login of a user begins a new day. The last login moves to the start of the newest
-- finished 10-minute window, and the logins before it to the same time on the days before.
\set ON_ERROR_STOP on
BEGIN;
WITH entries AS (
    SELECT l.id, l.occurred_at, l.action, u.id AS user_id,
        count(*) FILTER (WHERE l.action = 'login.succeeded')
            OVER (PARTITION BY u.id ORDER BY l.id) AS day
    FROM audit_log l
    JOIN users u ON u.id = CASE l.action WHEN 'login.failed' THEN l.target_id ELSE l.actor_id END
    WHERE u.username = ANY (string_to_array(:'names', ','))
), days AS (
    SELECT id, max(day) OVER one_user - day AS days_ago,
        max(occurred_at) FILTER (WHERE action = 'login.succeeded') OVER one_user
            - date_bin('10 minutes', now() - interval '12 minutes', 'epoch') AS back
    FROM entries WINDOW one_user AS (PARTITION BY user_id)
)
UPDATE audit_log l
SET occurred_at = l.occurred_at - back - make_interval(days => days_ago::int)
FROM days WHERE days.id = l.id;
-- The service looks at the last two hours again.
UPDATE activity_service SET checked_until = now() - interval '2 hours';
COMMIT;
