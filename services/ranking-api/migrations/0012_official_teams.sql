-- "Pokédex de todos" (3.5.0, docs/MARCADOR.md). Only adds one private table: no existing row or
-- column changes, and the previous Worker keeps working with it applied.
--
-- The team of each day as the ROMs build it, loaded once by `npm run admin:equipos` (never by a
-- client: day_teams is not used for the Pokédex). No endpoint returns it per day.
-- `species` = JSON array of the 6 species ids, sorted.
CREATE TABLE IF NOT EXISTS official_teams (
  game_id TEXT NOT NULL,
  play_date TEXT NOT NULL,
  species TEXT NOT NULL,
  PRIMARY KEY (game_id, play_date),
  CHECK (length(game_id) BETWEEN 1 AND 32),
  CHECK (length(play_date) = 10),
  CHECK (json_valid(species) AND json_array_length(species) = 6)
) WITHOUT ROWID;
