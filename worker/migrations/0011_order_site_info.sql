-- Optional details the client gives at checkout (domain, business address, trade licence, footer contacts),
-- kept as JSON so the team does not need to ask for them again while building the site.
ALTER TABLE orders ADD COLUMN site_info TEXT NOT NULL DEFAULT '';
