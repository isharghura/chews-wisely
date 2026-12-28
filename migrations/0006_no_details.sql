-- Google's page for a place turned out to add nothing a search result doesn't already carry
-- (hours come with the area lookup, and the dog, patio and busy-hour labels aren't returned at all),
-- so the column from 0005 goes again.
ALTER TABLE places DROP COLUMN details;
