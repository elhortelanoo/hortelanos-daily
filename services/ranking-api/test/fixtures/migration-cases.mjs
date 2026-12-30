/** Data and requests for migration-safety.test.js, shared with the script that records the answers. */

export const NOW = '2027-02-10T10:00:00Z';
const TODAY = '2027-02-10';
const GAMES = ['dailygold', 'dailysteven', 'dailyred', 'dailycintia'];
const DAYS = ['2027-02-07', '2027-02-08', '2027-02-09', TODAY];
const HANDLES = ['elhortelanoo', 'ana', 'beto', 'carla', 'dani.99', 'eva_x'];

/** Rows as a database with migrations 0001-0010 would hold them. */
export function dataSql() {
  const sql = [];
  let n = 0;
  DAYS.forEach((day, d) => {
    GAMES.forEach((game, g) => {
      HANDLES.forEach((handle, h) => {
        if ((d + g * 2 + h * 3) % 4 === 1 && !(handle === 'elhortelanoo' && day === TODAY)) return;
        n += 1;
        const turns = (n * 7) % 5 === 0 ? 'NULL' : 20 + ((n * 13) % 40);
        const alive = (n * 3) % 7 === 0 ? 'NULL' : (n % 6) + 1;
        const at = `${day}T0${(h + g) % 9}:${String((n * 11) % 60).padStart(2, '0')}:00.000Z`;
        sql.push(`INSERT INTO daily_wins (id, game_id, play_date, seed, instagram, device_id, won_at, alive_count, turns, rival_variant)
          VALUES ('w${n}', '${game}', '${day}', 's', '${handle}', 'device-mig-000${h}', '${at}', ${alive}, ${turns}, NULL);`);
      });
    });
  });
  HANDLES.forEach((handle, h) => {
    sql.push(`INSERT INTO device_identities (device_id, instagram, change_date, renames_today, updated_at)
      VALUES ('device-mig-000${h}', '${handle}', '2027-02-01', ${h % 3}, '2027-02-01T00:00:00.000Z');`);
  });
  sql.push(
    `INSERT INTO released_handles (instagram, released_by_device, released_at) VALUES ('old.name', 'device-mig-0001', '2027-01-20T00:00:00.000Z');`,
    `INSERT INTO event_clears (device_id, game_id, play_date, cleared_at) VALUES
      ('device-mig-0000', 'dailycintia', '2027-02-10', '2027-02-10T03:00:00.000Z'),
      ('device-mig-0002', 'dailycintia', '2027-02-08', '2027-02-08T03:00:00.000Z');`,
    `INSERT INTO device_avatars (device_id, content_type, image, updated_at) VALUES ('device-mig-0000', 'image/jpeg', '/9j/4AAQ', '2027-02-01T00:00:00.000Z');`,
    `INSERT INTO polls (id, question, options, opens_at, closes_at) VALUES ('p1', '¿A o B?', '["A","B"]', '2027-02-01T00:00:00Z', '2027-02-20T00:00:00Z');`,
    `INSERT INTO votes (poll_id, option_index, device_id, voted_at, instagram) VALUES ('p1', 1, 'device-mig-0001', '2027-02-02T00:00:00.000Z', 'ana');`,
    `INSERT INTO day_teams (game_id, play_date, species, reports) VALUES
      ('dailygold', '2027-02-09', '[1,2,3,4,5,6]', 3), ('dailygold', '${TODAY}', '[7,8,9,10,11,12]', 1),
      ('dailyred', '${TODAY}', '[1,4,7,25,133,150]', 2);`,
  );
  return sql.join('\n');
}

export function requests() {
  const list = [];
  for (const sort of ['time', 'turns']) {
    list.push(`/ranking/all?sort=${sort}`);
    for (const game of GAMES) {
      list.push(`/ranking/all?game=${game}&sort=${sort}`);
      for (const day of DAYS) list.push(`/ranking?game=${game}&date=${day}&sort=${sort}`);
    }
  }
  for (const handle of [...HANDLES, 'nobody']) {
    list.push(`/player/${handle}`);
    for (const game of GAMES) list.push(`/player/${handle}?game=${game}`);
  }
  for (const day of DAYS) list.push(`/stats/today?date=${day}`);
  for (const game of GAMES) {
    list.push(`/stats/pokemon?game=${game}`);
    for (const day of DAYS) list.push(`/stats/pokemon?game=${game}&date=${day}`);
  }
  return list;
}
