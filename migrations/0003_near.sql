-- Where each place is, so the map can ask for the ones around a point.
ALTER TABLE places ADD COLUMN lat REAL;
ALTER TABLE places ADD COLUMN lng REAL;
-- 1 when it came from a "restaurants around here" lookup. A place someone typed by name
-- only shows on the map once it has been read, so a pharmacy never turns up in the list.
ALTER TABLE places ADD COLUMN listed INTEGER NOT NULL DEFAULT 0;
UPDATE places SET lat = json_extract(json, '$.lat'), lng = json_extract(json, '$.lng');
CREATE INDEX places_spot ON places (lat, lng);
