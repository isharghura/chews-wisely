-- Google's own details for a place (labels such as "Dogs allowed", hours, how busy it gets by hour).
-- Kept apart from the search result in `json`, which is overwritten every time the place turns up in a search.
ALTER TABLE places ADD COLUMN details TEXT;
