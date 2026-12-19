-- Rival variant of the day sent with a win (POST /win `rival_variant`): Daily Cintia "dp" / "pt" /
-- "new", Daily Steven "aura" / "blasco". Any other value, and every Daily Cintia event day, is
-- stored as NULL. No endpoint returns this column.
--
-- Only adds a nullable column: the previous Worker keeps working with it applied. The new Worker
-- writes it on every win, so apply this migration BEFORE deploying the Worker.
-- No index: nothing reads it yet.
ALTER TABLE daily_wins ADD COLUMN rival_variant TEXT;
