-- Entries that are never suggested as a condition when an auto tag rule is created from an event.
--
-- An entry has the shape of a rule condition (field, operator, value) but only ever filters those
-- suggestions: existing rules keep matching whatever they match.
CREATE TABLE IF NOT EXISTS autoTagBlacklist
(
    "id"        text NOT NULL PRIMARY KEY,
    "variable"  text NOT NULL,
    "operator"  text NOT NULL,
    "value"     text NOT NULL,
    "createdAt" text NOT NULL
);
